package sync

import (
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"strings"
	"time"
	"whatsapp-app/sidecar/internal/store"
)

func (e *Engine) senderName(info types.MessageInfo) string {
	name := ""
	if e.Name != nil {
		name = store.CleanName(e.Name(info.Sender.ToNonAD()))
	}
	if info.Sender.Server == types.NewsletterServer {
		if name == "" && e.Store != nil {
			if chat, err := e.Store.Get(info.Sender.ToNonAD().String()); err == nil {
				if stored := store.CleanName(chat.Name); stored != "" && !store.IsFallbackName(stored) {
					name = stored
				}
			}
		}
		return store.FirstValidName(name, e.FallbackName(info.Sender.ToNonAD()))
	}
	return store.FirstValidName(name, info.PushName, e.FallbackName(info.Sender.ToNonAD()))
}

// quotedSender conserva el autor de la cita solo si es una persona.
func quotedSender(raw string) string {
	jid, err := types.ParseJID(raw)
	if err != nil || jid.User == "" || jid.Server != types.DefaultUserServer && jid.Server != types.HiddenUserServer {
		return ""
	}
	return jid.ToNonAD().String()
}

// mapMessage convierte protobuf a datos de conversación sin exponer claves multimedia.
func (e *Engine) mapMessage(info types.MessageInfo, m *waE2E.Message) store.Message {
	return e.mapMessageClassified(info, m, classifyMessage(m), "")
}

func (e *Engine) mapMessageClassified(info types.MessageInfo, m *waE2E.Message, classified classifiedMessage, originalChat string) store.Message {
	out := store.Message{ID: info.ID, ChatJID: info.Chat.ToNonAD().String(), SenderJID: info.Sender.ToNonAD().String(), FromMe: info.IsFromMe, Timestamp: info.Timestamp.Unix(), Kind: "unsupported", Reactions: []store.Reaction{}, ServerID: int(info.ServerID)}
	if originalChat != "" && originalChat != out.ChatJID {
		out.OriginalChatJID = originalChat
	}
	out.SenderName = e.senderName(info)
	if m == nil {
		return out
	}
	if classified.Kind != "" {
		out.Kind = classified.Kind
	}
	out.Text = classified.Text
	out.Caption = classified.Caption
	out.Media = classified.Media
	out.Link = classified.Link
	out.Poll, out.Location, out.Contacts = richFields(classified.Core)
	if out.Poll != nil && !info.Sender.IsEmpty() {
		out.PollAuthor = info.Sender.ToNonAD().String()
	}
	out.ViewOnce = classified.ViewOnce || viewOnceMedia(m)
	out.Forwarded = forwardScore(classified.Context)
	out.Mentions = classified.Context.GetMentionedJID()
	if ctx := classified.Context; ctx != nil && ctx.GetStanzaID() != "" {
		name := "Contacto sin nombre"
		if jid, err := types.ParseJID(ctx.GetParticipant()); err == nil {
			var resolved string
			if e.Name != nil {
				resolved = e.Name(jid)
			}
			name = store.FirstValidName(resolved, e.FallbackName(jid))
		}
		quoted := ctx.GetQuotedMessage()
		out.Quoted = &store.Quoted{ID: ctx.GetStanzaID(), SenderName: name, SenderJID: quotedSender(ctx.GetParticipant()), ChatJID: quotedGroup(ctx.GetRemoteJID(), out.ChatJID)}
		if quoted != nil && proto.Size(quoted) > 0 {
			parsed := classifyMessage(quoted)
			out.Quoted.Preview = parsed.Preview
			out.Quoted.Kind = parsed.Kind
			available := true
			out.Quoted.Available = &available
			hasThumb := parsed.Media != nil && parsed.Media.HasThumb
			out.Quoted.HasThumb = &hasThumb
		} else if e.Store != nil {
			if original, err := e.Store.GetMessage(out.ChatJID, out.Quoted.ID); err == nil {
				store.ResolveQuote(out.Quoted, &original)
			} else {
				store.ResolveQuote(out.Quoted, nil)
			}
		} else {
			store.ResolveQuote(out.Quoted, nil)
		}
	}
	if info.IsFromMe {
		out.Status = status("sent")
	}
	out.Clamp()
	return out
}
func limitText(s string) string {
	r := []rune(s)
	if len(r) > 65536 {
		r = r[:65536]
	}
	return string(r)
}
func optional(s string) *string {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	v := limitText(s)
	return &v
}
func (e *Engine) updateLastPreview(jid types.JID, id, previewText string) {
	jid = e.Canonical(jid)
	if current, err := e.Store.Get(jid.String()); err != nil ||
		current.Last == nil || current.Last.ID != id {
		return
	}
	e.update(jid, func(c *store.Chat) {
		if c.Last != nil && c.Last.ID == id {
			c.Last.Preview = previewText
		}
	})
}

func previewStored(m store.Message, fallback string) string {
	if m.Kind == "deleted" {
		return "Mensaje eliminado"
	}
	if m.Edited && m.Text != nil {
		r := []rune(strings.TrimSpace(*m.Text))
		if len(r) > 120 {
			r = r[:120]
		}
		return string(r)
	}
	if fallback == "" || fallback == store.StalePreview || fallback == store.UnsupportedPreview {
		return store.PreviewMessage(m)
	}
	return fallback
}

// emitMessage publica el mensaje; extra añade datos que solo usan los avisos.
func (e *Engine) emitMessage(m store.Message, live bool, extra ...map[string]any) {
	data := map[string]any{
		"message":   m,
		"live":      live,
		"muted":     false,
		"archived":  false,
		"chat_name": "",
		"chat_kind": "",
		"preview":   store.PreviewMessage(m),
	}
	if live && e.Store != nil {
		if chat, err := e.Store.Get(m.ChatJID); err == nil {
			data["muted"] = chat.Muted
			data["archived"] = chat.Archived
			data["chat_name"] = chat.Name
			data["chat_kind"] = chat.Kind
		}
	}
	for _, fields := range extra {
		for key, value := range fields {
			data[key] = value
		}
	}
	e.Emit("message_upsert", data)
}

func (e *Engine) persistMessage(info types.MessageInfo, m *waE2E.Message, skipMedia ...bool) bool {
	return e.persistWithLive(info, m, false, skipMedia...)
}

func (e *Engine) persistLive(info types.MessageInfo, m *waE2E.Message, skipMedia bool) bool {
	return e.persistWithLive(info, m, true, skipMedia)
}

func (e *Engine) persistMessageOriginal(info types.MessageInfo, m *waE2E.Message, original string, skipMedia ...bool) bool {
	return e.persistWithOriginal(info, m, false, original, skipMedia...)
}

func (e *Engine) persistLiveOriginal(info types.MessageInfo, m *waE2E.Message, original string, skipMedia bool) bool {
	return e.persistWithOriginal(info, m, true, original, skipMedia)
}

func (e *Engine) persistWithLive(info types.MessageInfo, m *waE2E.Message, live bool, skipMedia ...bool) bool {
	return e.persistWithOriginal(info, m, live, "", skipMedia...)
}

func (e *Engine) persistWithOriginal(info types.MessageInfo, m *waE2E.Message, live bool, original string, skipMedia ...bool) bool {
	if m == nil {
		return true
	}
	classified := classifyMessage(m)
	core := classified.Core
	if core == nil {
		return true
	}
	if pin, duration := extractPin(m, core); pin != nil {
		e.applyPin(info, pin, duration)
		if classified.Ignored {
			return true
		}
	}
	skip := classified.ViewOnce || (len(skipMedia) > 0 && skipMedia[0])
	chat := info.Chat.ToNonAD().String()
	if protocol := core.GetProtocolMessage(); protocol != nil {
		switch protocol.GetType() {
		case waE2E.ProtocolMessage_MESSAGE_EDIT:
			id := protocol.GetKey().GetID()
			old, err := e.Store.GetMessage(chat, id)
			if err != nil || !e.senderMatchesAuthor(info, old) {
				return true
			}
			editedPreview := preview(protocol.GetEditedMessage())
			updated := e.mapMessage(info, protocol.GetEditedMessage())
			old.Text = updated.Text
			old.Caption = updated.Caption
			old.Kind = updated.Kind
			had := hasLinkThumb(old)
			old.Link = updated.Link
			old.Edited, old.Mentions = true, updated.Mentions
			if e.Store.PutMessage(old) == nil {
				e.syncLinkThumb(old, had, classifyMessage(protocol.GetEditedMessage()).Core)
				e.updateLastPreview(info.Chat, id, editedPreview)
				e.emitMessage(old, false)
			}
		case waE2E.ProtocolMessage_REVOKE:
			id := protocol.GetKey().GetID()
			old, err := e.Store.GetMessage(chat, id)
			if err != nil {
				return true
			}
			if e.senderMatchesAuthor(info, old) {
				e.applyRevoke(info.Chat, id)
			} else if info.Chat.Server == types.GroupServer && e.VerifyGroupAdmin != nil {
				e.VerifyGroupAdmin(info, func(allowed bool) {
					if allowed {
						e.applyRevoke(info.Chat, id)
					}
				})
			}
		}
		return true
	}
	if core.GetEditedMessage() != nil {
		return true
	}
	if reaction := core.GetReactionMessage(); reaction != nil {
		id := reaction.GetKey().GetID()
		actor := info.Sender.ToNonAD().String()
		if result, err := e.Store.React(chat, id, actor, reaction.GetText(), info.IsFromMe); err == nil {
			e.Emit("reaction", map[string]any{"chat_jid": chat, "message_id": id, "reactions": result})
			if live {
				e.noticeReaction(info, chat, id, reaction.GetText())
			}
		}
		return true
	}
	if core.GetPollUpdateMessage() != nil {
		e.receivePollVote(info, chat, core)
		return true
	}
	if classified.Ignored {
		return true
	}
	out := e.mapMessageClassified(info, core, classified, original)
	if out.ID == "" {
		return false
	}
	// Lo eliminado «para mí» no vuelve ni se anuncia.
	if e.Store.DeletedForMe(chat, out.ID) {
		return true
	}
	old, oldErr := e.Store.GetMessage(chat, out.ID)
	if oldErr == nil {
		out.ClientID = old.ClientID
		out.RetryPayload = old.RetryPayload
		out.Reactions = old.Reactions
		if out.PollAuthor == "" {
			out.PollAuthor = old.PollAuthor
		}
		if old.Status != nil && *old.Status != "pending" {
			out.Status = old.Status
		}
	}
	if skip {
		out.Link = nil
	}
	if e.Store.PutMessage(out) != nil {
		return false
	}
	// Un borrado manda sobre la reentrega: no vuelve a guardar su miniatura.
	if (oldErr != nil || old.Kind != "deleted") && !e.syncLinkThumb(out, oldErr == nil && hasLinkThumb(old), core) {
		return false
	}
	// El eco o el historial de un envío propio también puede avanzar su fila.
	if oldErr == nil && out.FromMe {
		e.Store.SyncLast(chat, out.ID, "", e.emitRow)
	}
	if out.Media != nil && !skip {
		if e.Store.SaveMedia(chat, out.ID, core) != nil {
			return false
		}
	}
	if !live {
		e.emitMessage(out, false)
		return true
	}
	mention, reply := e.addressedToMe(classified.Context)
	e.emitMessage(out, true, map[string]any{"mentions_me": mention, "replies_me": reply, "chat_avatar": avatarKey(out.ChatJID), "sender_avatar": avatarKey(out.SenderJID)})
	return true
}

func (e *Engine) applyRevoke(jid types.JID, id string) {
	chat := jid.ToNonAD().String()
	old, err := e.Store.GetMessage(chat, id)
	if err != nil {
		return
	}
	pinned, _ := e.Store.Pinned(chat, time.Now())
	old.Kind = "deleted"
	old.Text = nil
	old.Caption = nil
	old.Media = nil
	old.Link = nil
	old.Poll = nil
	old.Location = nil
	old.Contacts = nil
	old.Quoted = nil
	if err = e.Store.DeleteMedia(chat, id); err != nil {
		return
	}
	if err = e.Store.PutMessage(old); err != nil {
		return
	}
	if pinned != nil && pinned.ID == id {
		e.Emit("chat_pinned", chatPinnedEvent(chat, nil))
	}
	e.updateLastPreview(jid, id, "Mensaje eliminado")
	e.Emit("message_deleted", map[string]any{"chat_jid": chat, "id": id})
}
