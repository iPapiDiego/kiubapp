package sync

import (
	"crypto/sha256"
	"encoding/hex"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"

	"whatsapp-app/sidecar/internal/store"
)

// Datos que solo usan los avisos del sistema; la interfaz los ignora.

// isOwn reconoce la cuenta propia tanto por número como por LID.
func (e *Engine) isOwn(raw string) bool {
	if raw == "" || e.OwnJID == nil {
		return false
	}
	jid, err := types.ParseJID(raw)
	own := e.OwnJID().ToNonAD()
	if err != nil || own.IsEmpty() {
		return false
	}
	jid = jid.ToNonAD()
	if jid == own {
		return true
	}
	if jid.Server != types.HiddenUserServer {
		return false
	}
	if e.ResolveLID != nil && e.ResolveLID(own).ToNonAD() == jid {
		return true
	}
	return e.ResolvePN != nil && e.ResolvePN(jid).ToNonAD() == own
}

// addressedToMe indica si el mensaje menciona esta cuenta o responde a uno suyo.
func (e *Engine) addressedToMe(ctx *waE2E.ContextInfo) (mention, reply bool) {
	if ctx == nil {
		return false, false
	}
	for _, raw := range ctx.GetMentionedJID() {
		if e.isOwn(raw) {
			mention = true
			break
		}
	}
	return mention, ctx.GetStanzaID() != "" && e.isOwn(ctx.GetParticipant())
}

// avatarKey nombra la miniatura ya cacheada de un JID (avatars/<clave>.png).
func avatarKey(jid string) string {
	sum := sha256.Sum256([]byte(jid))
	return hex.EncodeToString(sum[:])
}

// noticeData reúne el estado del chat que deciden las reglas de avisos.
func (e *Engine) noticeData(chatJID string) map[string]any {
	data := map[string]any{"chat_jid": chatJID, "muted": false, "archived": false, "chat_name": "", "chat_kind": "", "chat_avatar": avatarKey(chatJID)}
	if chat, err := e.Store.Get(chatJID); err == nil {
		data["muted"], data["archived"] = chat.Muted, chat.Archived
		data["chat_name"], data["chat_kind"] = chat.Name, chat.Kind
	}
	return data
}

// noticeReaction avisa de una reacción en vivo de otra persona a un mensaje mío.
func (e *Engine) noticeReaction(info types.MessageInfo, chat, id, emoji string) {
	if info.IsFromMe || emoji == "" {
		return
	}
	target, err := e.Store.GetMessage(chat, id)
	if err != nil || !target.FromMe {
		return
	}
	data := e.noticeData(target.ChatJID)
	sender := e.Canonical(info.Sender)
	data["sender_name"] = store.ClipRunes(e.display(sender), store.MaxNameRunes)
	data["sender_avatar"] = avatarKey(sender.String())
	data["emoji"] = store.ClipRunes(emoji, 8)
	e.Emit("reaction_notice", data)
}

// noticeStatus avisa de un estado nuevo de un contacto.
func (e *Engine) noticeStatus(info types.MessageInfo) {
	if info.IsFromMe || info.Sender.IsEmpty() || e.Now != nil && e.Now().Sub(info.Timestamp) > callFreshness {
		return
	}
	sender := e.Canonical(info.Sender)
	e.Emit("status_notice", map[string]any{"sender_jid": sender.String(), "sender_name": store.ClipRunes(e.display(sender), store.MaxNameRunes), "sender_avatar": avatarKey(sender.String())})
}
