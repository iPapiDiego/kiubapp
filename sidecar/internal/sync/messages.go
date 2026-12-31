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
	if !classified.ViewOnce {
		out.Poll, out.Location, out.Contacts = richFields(classified.Core)
	}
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
	chat, changed, err := e.Store.UpdateLastPreview(jid.String(), id, previewText)
	if err == nil && changed {
		e.Emit("chat_upsert", map[string]any{"chat": chat})
	}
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
	if fallback == "" || fallback == store.StalePreview || fallback == store.UnsupportedPreview || fallback == store.LegacyUnsupportedPreview {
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
		return e.receiveControl(info, protocol)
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
	var source []byte
	if out.Media != nil && !skip {
		source, _ = proto.Marshal(mediaSourceDescriptor(core))
	} else if hasLinkThumb(out) && !skip {
		source = linkThumbBytes(core)
	}
	res, err := e.Store.PutHistoryBatch([]store.HistoryItem{{Message: out, Source: source, Control: e.incomingOptions()}})
	if err != nil {
		return false
	}
	stored, ok := res.Latest[chat]
	if !ok {
		return true
	}
	out = stored
	if err = e.Store.ResolveEarlyReads(chat); err != nil {
		return false
	}
	if out.Kind == "deleted" {
		if oldErr == nil && old.Kind == "waiting" {
			e.removeDeletedWaiting(info.Chat, out.ID)
		}
		return true
	}
	if live {
		fresh := oldErr != nil
		replacement := oldErr == nil && old.Kind == "waiting"
		if info.IsFromMe && (fresh || replacement) {
			_, _, _ = e.Store.AdvanceReadTime(chat, info.Timestamp.Unix())
		}
		e.updateLiveChat(info, classified, out, skip, fresh, replacement)
		if info.IsFromMe && (fresh || replacement) {
			if chat, changed, err := e.Store.AdvanceReadTime(info.Chat.String(), info.Timestamp.Unix()); err == nil && changed {
				e.Emit("chat_upsert", map[string]any{"chat": chat})
			}
		}
		if !fresh && !replacement && !info.IsFromMe {
			return true
		}
	}
	// Un borrado manda sobre la reentrega: no vuelve a guardar su miniatura.
	if !out.Edited && (oldErr != nil || old.Kind != "deleted") && !e.syncLinkThumb(out, oldErr == nil && hasLinkThumb(old), core) {
		return false
	}
	// El eco o el historial de un envío propio también puede avanzar su fila.
	if oldErr == nil && out.FromMe {
		e.Store.SyncLast(chat, out.ID, "", e.emitRow)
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
