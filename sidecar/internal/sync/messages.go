package sync

import (
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"strings"
	"whatsapp-app/sidecar/internal/store"
)

// mapMessage convierte protobuf a datos de conversación sin exponer claves multimedia.
func (e *Engine) mapMessage(info types.MessageInfo, m *waE2E.Message) store.Message {
	out := store.Message{ID: info.ID, ChatJID: info.Chat.ToNonAD().String(), SenderJID: info.Sender.ToNonAD().String(), FromMe: info.IsFromMe, Timestamp: info.Timestamp.Unix(), Kind: "unsupported", Reactions: []store.Reaction{}}
	if e.Name != nil {
		out.SenderName = e.Name(info.Sender.ToNonAD())
	}
	if out.SenderName == "" {
		out.SenderName = info.PushName
	}
	if out.SenderName == "" {
		out.SenderName = e.FallbackName(info.Sender.ToNonAD())
	}
	if m == nil {
		return out
	}
	var ctx *waE2E.ContextInfo
	switch {
	case m.GetConversation() != "":
		out.Kind = "text"
		v := limitText(m.GetConversation())
		out.Text = &v
	case m.GetExtendedTextMessage() != nil:
		x := m.GetExtendedTextMessage()
		out.Kind = "text"
		v := limitText(x.GetText())
		out.Text = &v
		ctx = x.GetContextInfo()
	case m.GetImageMessage() != nil:
		x := m.GetImageMessage()
		out.Kind = "image"
		out.Media = &store.Media{MIME: x.GetMimetype(), Size: x.GetFileLength(), HasThumb: len(x.GetJPEGThumbnail()) > 0}
		out.Caption = optional(x.GetCaption())
		ctx = x.GetContextInfo()
	case m.GetVideoMessage() != nil:
		x := m.GetVideoMessage()
		out.Kind = "video"
		out.Media = &store.Media{MIME: x.GetMimetype(), Size: x.GetFileLength(), Duration: x.GetSeconds(), HasThumb: len(x.GetJPEGThumbnail()) > 0}
		out.Caption = optional(x.GetCaption())
		ctx = x.GetContextInfo()
	case m.GetAudioMessage() != nil:
		x := m.GetAudioMessage()
		out.Kind = "audio"
		if x.GetPTT() {
			out.Kind = "voice"
		}
		out.Media = &store.Media{MIME: x.GetMimetype(), Size: x.GetFileLength(), Duration: x.GetSeconds()}
		ctx = x.GetContextInfo()
	case m.GetDocumentMessage() != nil:
		x := m.GetDocumentMessage()
		out.Kind = "document"
		out.Media = &store.Media{MIME: x.GetMimetype(), Size: x.GetFileLength(), FileName: x.GetFileName(), HasThumb: len(x.GetJPEGThumbnail()) > 0}
		out.Caption = optional(x.GetCaption())
		ctx = x.GetContextInfo()
	case m.GetStickerMessage() != nil:
		x := m.GetStickerMessage()
		out.Kind = "sticker"
		out.Media = &store.Media{MIME: x.GetMimetype(), Size: x.GetFileLength()}
		ctx = x.GetContextInfo()
	case m.GetLocationMessage() != nil:
		out.Kind = "location"
	case m.GetContactMessage() != nil:
		out.Kind = "contact"
	case m.GetPollCreationMessage() != nil || m.GetPollCreationMessageV2() != nil || m.GetPollCreationMessageV3() != nil:
		out.Kind = "poll"
	}
	if ctx != nil && ctx.GetStanzaID() != "" {
		name := "Contacto sin nombre"
		if jid, err := types.ParseJID(ctx.GetParticipant()); err == nil {
			if e.Name != nil {
				name = e.Name(jid)
			}
			if name == "" {
				name = e.FallbackName(jid)
			}
		}
		out.Quoted = &store.Quoted{ID: ctx.GetStanzaID(), SenderName: name, Preview: preview(ctx.GetQuotedMessage())}
	}
	if info.IsFromMe {
		out.Status = status("sent")
	}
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
func (e *Engine) persistMessage(info types.MessageInfo, m *waE2E.Message, skipMedia ...bool) bool {
	if m == nil {
		return true
	}
	chat := info.Chat.ToNonAD().String()
	if protocol := m.GetProtocolMessage(); protocol != nil && protocol.GetType() == waE2E.ProtocolMessage_MESSAGE_EDIT {
		id := protocol.GetKey().GetID()
		if old, err := e.Store.GetMessage(chat, id); err == nil {
			updated := e.mapMessage(info, protocol.GetEditedMessage())
			old.Text = updated.Text
			old.Caption = updated.Caption
			old.Kind = updated.Kind
			old.Edited = true
			if e.Store.PutMessage(old) == nil {
				e.update(info.Chat, func(c *store.Chat) {
					if c.Last != nil && c.Last.ID == id {
						c.Last.Preview = "✏️ Mensaje editado"
					}
				})
				e.Emit("message_upsert", map[string]any{"message": old})
			}
		}
		return true
	}
	if protocol := m.GetProtocolMessage(); protocol != nil && protocol.GetType() == waE2E.ProtocolMessage_REVOKE {
		id := protocol.GetKey().GetID()
		if old, err := e.Store.GetMessage(chat, id); err == nil {
			old.Kind = "deleted"
			old.Text = nil
			old.Caption = nil
			old.Media = nil
			old.Quoted = nil
			_ = e.Store.DeleteMedia(chat, id)
			_ = e.Store.PutMessage(old)
			e.update(info.Chat, func(c *store.Chat) {
				if c.Last != nil && c.Last.ID == id {
					c.Last.Preview = "Mensaje eliminado"
				}
			})
			e.Emit("message_deleted", map[string]any{"chat_jid": chat, "id": id})
		}
		return true
	}
	if reaction := m.GetReactionMessage(); reaction != nil {
		id := reaction.GetKey().GetID()
		actor := info.Sender.ToNonAD().String()
		if result, err := e.Store.React(chat, id, actor, reaction.GetText(), info.IsFromMe); err == nil {
			e.Emit("reaction", map[string]any{"chat_jid": chat, "message_id": id, "reactions": result})
		}
		return true
	}
	out := e.mapMessage(info, m)
	if out.ID == "" {
		return false
	}
	if old, err := e.Store.GetMessage(chat, out.ID); err == nil {
		out.ClientID = old.ClientID
		out.Reactions = old.Reactions
		if old.Status != nil && *old.Status != "pending" {
			out.Status = old.Status
		}
	}
	if e.Store.PutMessage(out) != nil {
		return false
	}
	if out.Media != nil && (len(skipMedia) == 0 || !skipMedia[0]) {
		if e.Store.SaveMedia(chat, out.ID, m) != nil {
			return false
		}
	}
	e.Emit("message_upsert", map[string]any{"message": out})
	return true
}
