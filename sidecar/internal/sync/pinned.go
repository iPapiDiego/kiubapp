package sync

import (
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/store"
)

func extractPin(m, core *waE2E.Message) (*waE2E.PinInChatMessage, uint32) {
	pin := m.GetPinInChatMessage()
	if pin == nil && core != m {
		pin = core.GetPinInChatMessage()
	}
	if pin == nil {
		return nil, 0
	}
	var duration uint32
	if info := m.GetMessageContextInfo(); info != nil {
		duration = info.GetMessageAddOnDurationInSecs()
	}
	if duration == 0 && core != m {
		if info := core.GetMessageContextInfo(); info != nil {
			duration = info.GetMessageAddOnDurationInSecs()
		}
	}
	return pin, duration
}

func chatPinnedEvent(chat string, pinned *store.PinnedMessage) map[string]any {
	event := map[string]any{"chat_jid": chat, "pinned": nil}
	if pinned != nil {
		event["pinned"] = pinned
	}
	return event
}

func (e *Engine) canPin(info types.MessageInfo, chat types.JID) bool {
	switch chat.Server {
	case types.GroupServer:
		return true
	case types.DefaultUserServer, types.HiddenUserServer:
		if info.IsFromMe {
			return true
		}
		sender := e.Canonical(info.Sender)
		if sender.IsEmpty() {
			return false
		}
		if sender == chat {
			return true
		}
		if e.OwnJID != nil {
			own := e.Canonical(e.OwnJID())
			return !own.IsEmpty() && sender == own
		}
		return false
	default:
		return false
	}
}

func (e *Engine) applyPin(info types.MessageInfo, pin *waE2E.PinInChatMessage, duration uint32) {
	if e.Store == nil || pin == nil {
		return
	}
	kind := pin.GetType()
	if kind != waE2E.PinInChatMessage_PIN_FOR_ALL && kind != waE2E.PinInChatMessage_UNPIN_FOR_ALL {
		return
	}
	key := pin.GetKey()
	if key == nil || key.GetID() == "" {
		return
	}
	jid := e.Canonical(info.Chat)
	if jid.IsEmpty() || jid == types.StatusBroadcastJID || !e.canPin(info, jid) {
		return
	}
	chat := jid.String()
	id := key.GetID()
	if kind == waE2E.PinInChatMessage_UNPIN_FOR_ALL {
		if removed, err := e.Store.Unpin(chat, id); err == nil && removed {
			e.Emit("chat_pinned", chatPinnedEvent(chat, nil))
		}
		return
	}
	expires := int64(0)
	if duration > 0 {
		base := info.Timestamp.Unix()
		if base <= 0 || base < time.Now().AddDate(-1, 0, 0).Unix() {
			base = time.Now().Unix()
		}
		expires = base + int64(duration)
	}
	pinned, changed, err := e.Store.SetPinned(chat, id, expires, time.Now())
	if err == nil && pinned != nil && changed {
		e.Emit("chat_pinned", chatPinnedEvent(chat, pinned))
	}
}
