package sync

import (
	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/store"
)

// sameActor compara identidades resolviendo alias LID/número cuando están disponibles.
func (e *Engine) sameActor(a, b types.JID) bool {
	a, b = a.ToNonAD(), b.ToNonAD()
	if a.IsEmpty() || b.IsEmpty() {
		return false
	}
	if a == b {
		return true
	}
	resolvePN := func(j types.JID) types.JID {
		if j.Server == types.HiddenUserServer && e.ResolvePN != nil {
			if pn := e.ResolvePN(j); !pn.IsEmpty() {
				return pn.ToNonAD()
			}
		}
		return j
	}
	ap, bp := resolvePN(a), resolvePN(b)
	if ap == bp {
		return true
	}
	resolveLID := func(j types.JID) types.JID {
		if j.Server == types.DefaultUserServer && e.ResolveLID != nil {
			if lid := e.ResolveLID(j); !lid.IsEmpty() {
				return lid.ToNonAD()
			}
		}
		return j
	}
	return resolveLID(a) == resolveLID(b)
}

// senderMatchesAuthor valida que quien envía la edición o el borrado sea el autor
// del mensaje original, incluyendo aliases LID/número y envíos propios desde otro dispositivo.
func (e *Engine) senderMatchesAuthor(info types.MessageInfo, old store.Message) bool {
	if old.FromMe && info.IsFromMe {
		return true
	}
	senders := []types.JID{info.Sender}
	if !info.SenderAlt.IsEmpty() {
		senders = append(senders, info.SenderAlt)
	}
	if old.FromMe && e.OwnJID != nil {
		if own := e.OwnJID(); !own.IsEmpty() {
			for _, sender := range senders {
				if e.sameActor(sender, own) {
					return true
				}
			}
		}
	}
	author, err := types.ParseJID(old.SenderJID)
	if err != nil {
		author = types.JID{}
	}
	for _, sender := range senders {
		if e.sameActor(sender, author) {
			return true
		}
	}
	return false
}
