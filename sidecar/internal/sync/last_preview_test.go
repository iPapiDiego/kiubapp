package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func newPreviewHarness(t *testing.T) (*store.Store, *Engine, *[]string, types.JID) {
	t.Helper()
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	seen := []string{}
	e := &Engine{Store: s, Emit: func(name string, _ any) { seen = append(seen, name) }}
	return s, e, &seen, types.NewJID("123", types.DefaultUserServer)
}

func liveMessage(e *Engine, jid types.JID, id string, ts int64, text string) {
	e.Handle(&events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: jid, Sender: jid},
			ID:            id, Timestamp: time.Unix(ts, 0),
		},
		Message: &waE2E.Message{Conversation: proto.String(text)},
	})
}

func revokeEvent(id string, ts int64) *events.Message {
	return &events.Message{
		Info: types.MessageInfo{ID: "revoke", Timestamp: time.Unix(ts, 0)},
		Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
			Type: waE2E.ProtocolMessage_REVOKE.Enum(),
			Key:  &waCommon.MessageKey{ID: proto.String(id)},
		}},
	}
}

func editEvent(id, text string, ts int64) *events.Message {
	return &events.Message{
		Info: types.MessageInfo{ID: "edit", Timestamp: time.Unix(ts, 0)},
		Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
			Type:          waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(),
			Key:           &waCommon.MessageKey{ID: proto.String(id)},
			EditedMessage: &waE2E.Message{Conversation: proto.String(text)},
		}},
	}
}

func countEvent(list []string, name string) int {
	count := 0
	for _, item := range list {
		if item == name {
			count++
		}
	}
	return count
}

func webEntry(id string, ts uint64, message *waE2E.Message) *waWeb.WebMessageInfo {
	return &waWeb.WebMessageInfo{
		Key:              &waCommon.MessageKey{ID: proto.String(id)},
		MessageTimestamp: proto.Uint64(ts),
		Message:          message,
	}
}

func TestRevokeLastMessageUpdatesPreview(t *testing.T) {
	s, e, seen, jid := newPreviewHarness(t)
	liveMessage(e, jid, "last", 100, "texto secreto")
	other := types.NewJID("456", types.DefaultUserServer)
	liveMessage(e, other, "other", 150, "otro chat")
	before, err := s.List(store.Query{Filter: "all", Limit: 10})
	if err != nil || len(before.Chats) != 2 || before.Chats[0].JID != other.String() {
		t.Fatal("order before revoke")
	}
	*seen = (*seen)[:0]
	ev := revokeEvent("last", 500)
	ev.Info.Chat = jid
	ev.Info.Sender = jid
	e.Handle(ev)
	chat, err := s.Get(jid.String())
	if err != nil || chat.Last == nil || chat.Last.Preview != "Mensaje eliminado" ||
		chat.Last.ID != "last" || chat.Last.Timestamp != 100 || chat.Unread != 1 {
		t.Fatal("revoke last did not keep timestamp/unread")
	}
	if countEvent(*seen, "chat_upsert") == 0 {
		t.Fatal("missing chat_upsert on revoke of last")
	}
	after, _ := s.List(store.Query{Filter: "all", Limit: 10})
	if len(after.Chats) != 2 || after.Chats[0].JID != other.String() ||
		after.Chats[1].JID != jid.String() {
		t.Fatal("revoke changed order")
	}
	if stored, err := s.GetMessage(jid.String(), "last"); err != nil || stored.Kind != "deleted" {
		t.Fatal("message not marked deleted")
	}
}

func TestEditLastMessageUpdatesPreview(t *testing.T) {
	s, e, seen, jid := newPreviewHarness(t)
	liveMessage(e, jid, "last", 100, "texto viejo")
	*seen = (*seen)[:0]
	ev := editEvent("last", "texto editado", 500)
	ev.Info.Chat = jid
	ev.Info.Sender = jid
	e.Handle(ev)
	chat, err := s.Get(jid.String())
	if err != nil || chat.Last == nil || chat.Last.Preview != "texto editado" ||
		chat.Last.ID != "last" || chat.Last.Timestamp != 100 || chat.Unread != 1 {
		t.Fatal("edit last did not update preview safely")
	}
	if countEvent(*seen, "chat_upsert") == 0 {
		t.Fatal("missing chat_upsert on edit of last")
	}
	if stored, err := s.GetMessage(jid.String(), "last"); err != nil ||
		!stored.Edited || stored.Text == nil || *stored.Text != "texto editado" {
		t.Fatal("edited message not updated")
	}
}

func TestControlOnNonLastKeepsListUnchanged(t *testing.T) {
	s, e, seen, jid := newPreviewHarness(t)
	liveMessage(e, jid, "older", 100, "mensaje viejo")
	liveMessage(e, jid, "latest", 200, "mensaje último")
	*seen = (*seen)[:0]
	revoke := revokeEvent("older", 300)
	revoke.Info.Chat = jid
	revoke.Info.Sender = jid
	e.Handle(revoke)
	edit := editEvent("older", "texto cambiado", 400)
	edit.Info.Chat = jid
	edit.Info.Sender = jid
	e.Handle(edit)
	chat, err := s.Get(jid.String())
	if err != nil || chat.Last == nil || chat.Last.ID != "latest" ||
		chat.Last.Preview != "mensaje último" || chat.Last.Timestamp != 200 || chat.Unread != 2 {
		t.Fatal("control on non-last changed chat")
	}
	if countEvent(*seen, "chat_upsert") != 0 {
		t.Fatal("unexpected chat_upsert for non-last control")
	}
}

func TestHistoryThenRevokeOrEditLast(t *testing.T) {
	for _, mode := range []string{"revoke", "edit"} {
		s, e, seen, _ := newPreviewHarness(t)
		group := types.NewJID("123", types.GroupServer)
		e.Handle(historyChunk(webEntry(
			"hist", 100, &waE2E.Message{Conversation: proto.String("texto historial")},
		)))
		chat, err := s.Get(group.String())
		if err != nil || chat.Last == nil || chat.Last.Preview != "texto historial" {
			t.Fatal("history preview")
		}
		*seen = (*seen)[:0]
		var ev *events.Message
		if mode == "revoke" {
			ev = revokeEvent("hist", 500)
		} else {
			ev = editEvent("hist", "texto corregido", 500)
		}
		ev.Info.Chat = group
		ev.Info.Sender = group
		e.Handle(ev)
		chat, err = s.Get(group.String())
		want := "Mensaje eliminado"
		if mode == "edit" {
			want = "texto corregido"
		}
		if err != nil || chat.Last == nil || chat.Last.Preview != want ||
			chat.Last.Timestamp != 100 || chat.Unread != 1 {
			t.Fatal("post-history control preview")
		}
		if countEvent(*seen, "chat_upsert") == 0 {
			t.Fatal("missing chat_upsert after history control")
		}
	}
}

func TestHistoryControlAfterRealDoesNotLeaveOldPreview(t *testing.T) {
	for _, mode := range []string{"revoke", "edit"} {
		s, e, _, _ := newPreviewHarness(t)
		group := types.NewJID("123", types.GroupServer)
		var control *waE2E.Message
		want := "Mensaje eliminado"
		if mode == "revoke" {
			control = &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
				Type: waE2E.ProtocolMessage_REVOKE.Enum(),
				Key:  &waCommon.MessageKey{ID: proto.String("hist")},
			}}
		} else {
			want = "texto editado"
			control = &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
				Type:          waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(),
				Key:           &waCommon.MessageKey{ID: proto.String("hist")},
				EditedMessage: &waE2E.Message{Conversation: proto.String("texto editado")},
			}}
		}
		e.Handle(historyChunk(
			webEntry("hist", 100, &waE2E.Message{Conversation: proto.String("secreto")}),
			webEntry("control", 200, control),
		))
		chat, err := s.Get(group.String())
		if err != nil || chat.Last == nil || chat.Last.Preview != want || chat.Last.Timestamp != 100 {
			t.Fatal("history control leaked old preview")
		}
	}
}
