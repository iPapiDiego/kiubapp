package sync

import (
	"time"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/store"
)

// Revoke deja el mensaje como eliminado, igual que un borrado recibido.
func (e *Engine) Revoke(jid types.JID, id string) { e.applyRevoke(jid, id) }

// Edited publica la edición que esta cuenta acaba de enviar y su vista previa.
func (e *Engine) Edited(m store.Message) {
	if jid, err := types.ParseJID(m.ChatJID); err == nil {
		text := ""
		if m.Text != nil {
			text = *m.Text
		} else if m.Caption != nil {
			text = *m.Caption
		}
		e.updateLastPreview(jid, m.ID, previewStored(store.Message{Kind: m.Kind, Text: &text, Edited: true}, ""))
	}
	e.emitMessage(m, false)
}

// RemoveForMe quita el mensaje de este equipo sin dejar rastro visible.
func (e *Engine) deletedIn(chat types.JID) func(string) bool {
	return func(id string) bool { return e.Store.DeletedForMe(chat.String(), id) }
}

func (e *Engine) RemoveForMe(jid types.JID, id string) error {
	chat := jid.ToNonAD().String()
	row, unpinned, err := e.Store.DeleteForMe(chat, id)
	if err != nil {
		return err
	}
	if e.Removed != nil {
		e.Removed(chat, id)
	}
	e.Emit("message_deleted", map[string]any{"chat_jid": chat, "id": id, "removed": true})
	if unpinned {
		e.Emit("chat_pinned", chatPinnedEvent(chat, nil))
	}
	if row != nil {
		e.emitRow(*row)
	}
	return nil
}

// Pin fija (seconds > 0) o quita el fijado que esta cuenta acaba de enviar.
func (e *Engine) Pin(jid types.JID, id string, seconds int) error {
	chat := jid.ToNonAD().String()
	if seconds == 0 {
		removed, err := e.Store.Unpin(chat, id)
		if removed {
			e.Emit("chat_pinned", chatPinnedEvent(chat, nil))
		}
		return err
	}
	now := time.Now()
	pinned, changed, err := e.Store.SetPinned(chat, id, now.Unix()+int64(seconds), now)
	if pinned != nil && changed {
		e.Emit("chat_pinned", chatPinnedEvent(chat, pinned))
	}
	return err
}

// deletedForMe aplica el «eliminar para mí» hecho en otro dispositivo.
func (e *Engine) deletedForMe(v *events.DeleteForMe) {
	if jid := e.Canonical(v.ChatJID); !jid.IsEmpty() && v.MessageID != "" {
		_ = e.RemoveForMe(jid, v.MessageID)
	}
}

// Person une LID y número sin mover chats: es la identidad de un recibo.
func (e *Engine) Person(jid types.JID) types.JID {
	jid = jid.ToNonAD()
	if jid.Server == types.HiddenUserServer && e.ResolvePN != nil {
		if pn := e.ResolvePN(jid).ToNonAD(); pn.Server == types.DefaultUserServer {
			return pn
		}
	}
	return jid
}

// recordReceipts guarda quién recibió, leyó o reprodujo mensajes propios.
func (e *Engine) recordReceipts(chat types.JID, v *events.Receipt) {
	kind := map[types.ReceiptType]string{types.ReceiptTypeDelivered: "delivered", types.ReceiptTypeRead: "read", types.ReceiptTypePlayed: "played"}[v.Type]
	// Los recibos de los dispositivos propios no dicen nada de la otra persona.
	if kind == "" || v.IsFromMe || v.Sender.IsEmpty() {
		return
	}
	user := e.Person(v.Sender)
	if e.OwnJID != nil && e.sameActor(user, e.OwnJID()) {
		return
	}
	at := v.Timestamp.Unix()
	if v.Timestamp.IsZero() {
		at = time.Now().Unix()
	}
	for _, id := range v.MessageIDs {
		_ = e.Store.PutReceipt(chat.String(), id, user.String(), kind, at)
	}
}
