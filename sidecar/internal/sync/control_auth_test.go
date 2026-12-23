package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

type authHarness struct {
	s    *store.Store
	e    *Engine
	seen *[]string
}

func newAuthHarness(t *testing.T, pn, lid types.JID) *authHarness {
	t.Helper()
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	seen := []string{}
	e := &Engine{
		Store: s,
		Emit:  func(name string, _ any) { seen = append(seen, name) },
		ResolvePN: func(j types.JID) types.JID {
			if j == lid {
				return pn
			}
			return types.JID{}
		},
		ResolveLID: func(j types.JID) types.JID {
			if j == pn {
				return lid
			}
			return types.JID{}
		},
	}
	return &authHarness{s: s, e: e, seen: &seen}
}

func (h *authHarness) live(chat, sender types.JID, isGroup bool, id, text string, ts int64) {
	h.e.Handle(&events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: chat, Sender: sender, IsGroup: isGroup},
			ID:            id, Timestamp: time.Unix(ts, 0),
		},
		Message: &waE2E.Message{Conversation: proto.String(text)},
	})
}

func controlMessage(kind waE2E.ProtocolMessage_Type, target, text string) *waE2E.Message {
	protocol := &waE2E.ProtocolMessage{Type: kind.Enum(), Key: &waCommon.MessageKey{ID: proto.String(target)}}
	if kind == waE2E.ProtocolMessage_MESSAGE_EDIT {
		protocol.EditedMessage = &waE2E.Message{Conversation: proto.String(text)}
	}
	return &waE2E.Message{ProtocolMessage: protocol}
}

func (h *authHarness) control(chat, sender types.JID, isGroup, fromMe bool, id string, kind waE2E.ProtocolMessage_Type, target, text string) {
	h.e.Handle(&events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: chat, Sender: sender, IsFromMe: fromMe, IsGroup: isGroup},
			ID:            id, Timestamp: time.Unix(500, 0),
		},
		Message: controlMessage(kind, target, text),
	})
}

func TestEditAndRevokeRequireOriginalAuthor(t *testing.T) {
	author := types.NewJID("51912942303", types.DefaultUserServer)
	other := types.NewJID("51912942304", types.DefaultUserServer)
	h := newAuthHarness(t, author, types.NewJID("111", types.HiddenUserServer))
	h.live(author, author, false, "m1", "original", 100)
	*h.seen = (*h.seen)[:0]
	h.control(author, other, false, false, "e1", waE2E.ProtocolMessage_MESSAGE_EDIT, "m1", "falsificado")
	h.control(author, other, false, false, "r1", waE2E.ProtocolMessage_REVOKE, "m1", "")
	if len(*h.seen) != 0 {
		t.Fatalf("unauthorized controls emitted events: %v", *h.seen)
	}
	msg, err := h.s.GetMessage(author.String(), "m1")
	if err != nil || msg.Kind != "text" || msg.Text == nil || *msg.Text != "original" || msg.Edited {
		t.Fatalf("unauthorized control changed message: %+v, %v", msg, err)
	}
	chat, err := h.s.Get(author.String())
	if err != nil || chat.Last == nil || chat.Last.Preview != "original" || chat.Last.ID != "m1" {
		t.Fatalf("unauthorized control changed chat: %+v, %v", chat, err)
	}
	h.control(author, author, false, false, "e2", waE2E.ProtocolMessage_MESSAGE_EDIT, "m1", "editado")
	msg, err = h.s.GetMessage(author.String(), "m1")
	if err != nil || msg.Text == nil || *msg.Text != "editado" || !msg.Edited {
		t.Fatalf("author edit ignored: %+v, %v", msg, err)
	}
	h.control(author, author, false, false, "r2", waE2E.ProtocolMessage_REVOKE, "m1", "")
	msg, err = h.s.GetMessage(author.String(), "m1")
	if err != nil || msg.Kind != "deleted" {
		t.Fatalf("author revoke ignored: %+v, %v", msg, err)
	}
	chat, _ = h.s.Get(author.String())
	if chat.Last == nil || chat.Last.Preview != "Mensaje eliminado" {
		t.Fatalf("author revoke preview: %+v", chat.Last)
	}
}

func TestGroupControlAndUnknownOriginal(t *testing.T) {
	group := types.NewJID("123", types.GroupServer)
	author := types.NewJID("51912942303", types.DefaultUserServer)
	other := types.NewJID("51912942304", types.DefaultUserServer)
	h := newAuthHarness(t, author, types.NewJID("111", types.HiddenUserServer))
	h.live(group, author, true, "g1", "hola grupo", 100)
	*h.seen = (*h.seen)[:0]
	// El sidecar no conoce administradores de grupo: un tercero no puede borrar.
	h.control(group, other, true, false, "r1", waE2E.ProtocolMessage_REVOKE, "g1", "")
	h.control(group, other, true, false, "e1", waE2E.ProtocolMessage_MESSAGE_EDIT, "g1", "otro")
	h.control(group, author, true, false, "r2", waE2E.ProtocolMessage_REVOKE, "missing", "")
	if len(*h.seen) != 0 {
		t.Fatalf("invalid group controls emitted events: %v", *h.seen)
	}
	msg, err := h.s.GetMessage(group.String(), "g1")
	if err != nil || msg.Kind != "text" || msg.Text == nil || *msg.Text != "hola grupo" {
		t.Fatalf("invalid group controls changed message: %+v, %v", msg, err)
	}
	h.control(group, author, true, false, "r3", waE2E.ProtocolMessage_REVOKE, "g1", "")
	msg, err = h.s.GetMessage(group.String(), "g1")
	if err != nil || msg.Kind != "deleted" {
		t.Fatalf("author group revoke ignored: %+v, %v", msg, err)
	}
}

func TestControlAcceptsLIDNumberAliasAndOwnDevice(t *testing.T) {
	pn := types.NewJID("51912942303", types.DefaultUserServer)
	lid := types.NewJID("111", types.HiddenUserServer)
	h := newAuthHarness(t, pn, lid)
	h.live(pn, pn, false, "alias", "original", 100)
	*h.seen = (*h.seen)[:0]
	// LID en el evento, PN en el mensaje guardado.
	h.control(pn, lid, false, false, "e1", waE2E.ProtocolMessage_MESSAGE_EDIT, "alias", "por alias")
	msg, err := h.s.GetMessage(pn.String(), "alias")
	if err != nil || msg.Text == nil || *msg.Text != "por alias" {
		t.Fatalf("LID alias edit ignored: %+v, %v", msg, err)
	}
	// Mensaje propio enviado desde otro dispositivo.
	own := types.NewJID("51912942399", types.DefaultUserServer)
	h.live(own, own, false, "own1", "mio", 200)
	h.control(own, own, false, true, "r1", waE2E.ProtocolMessage_REVOKE, "own1", "")
	msg, err = h.s.GetMessage(own.String(), "own1")
	if err != nil || msg.Kind != "deleted" {
		t.Fatalf("own-device revoke ignored: %+v, %v", msg, err)
	}
}
