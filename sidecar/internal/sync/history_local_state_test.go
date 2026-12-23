package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func fullHistory(conversations ...*waHistorySync.Conversation) *events.HistorySync {
	return &events.HistorySync{Data: &waHistorySync.HistorySync{
		SyncType:      waHistorySync.HistorySync_FULL.Enum(),
		Progress:      proto.Uint32(100),
		Conversations: conversations,
	}}
}

func historyConversation(id string, unread, pinned uint32, archived bool, mute uint64, messages ...*waWeb.WebMessageInfo) *waHistorySync.Conversation {
	conversation := &waHistorySync.Conversation{
		ID:          proto.String(id),
		UnreadCount: proto.Uint32(unread),
		Pinned:      proto.Uint32(pinned),
		Archived:    proto.Bool(archived),
	}
	if mute > 0 {
		conversation.MuteEndTime = proto.Uint64(mute)
	}
	for _, message := range messages {
		conversation.Messages = append(conversation.Messages, &waHistorySync.HistorySyncMsg{Message: message})
	}
	return conversation
}

func webMessage(id string, ts uint64) *waWeb.WebMessageInfo {
	return &waWeb.WebMessageInfo{
		Key:              &waCommon.MessageKey{ID: proto.String(id)},
		MessageTimestamp: proto.Uint64(ts),
		Message:          &waE2E.Message{Conversation: proto.String("historial")},
	}
}

func historyHarness(t *testing.T) (*store.Store, *Engine) {
	t.Helper()
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s, &Engine{Store: s, Emit: func(string, any) {}}
}

func TestFullHistoryWithoutConversationsIsComplete(t *testing.T) {
	s, e := historyHarness(t)
	e.Handle(fullHistory())
	if s.HistoryState() != "complete" {
		t.Fatalf("history state = %q", s.HistoryState())
	}
}

func TestHistoryKeepsNewerLocalState(t *testing.T) {
	s, e := historyHarness(t)
	jid := types.NewJID("123", types.DefaultUserServer)
	if _, err := s.Update(jid.String(), func(chat *store.Chat) {
		chat.Unread = 0
		chat.Pinned = true
		chat.Archived = true
		chat.Muted = true
		chat.LocalActivity = 1000
		chat.Last = &store.Last{ID: "local", Timestamp: 900}
	}); err != nil {
		t.Fatal(err)
	}
	e.Handle(fullHistory(historyConversation(
		jid.String(), 7, 0, false, uint64(time.Now().Add(time.Hour).Unix()), webMessage("h1", 500),
	)))
	chat, err := s.Get(jid.String())
	if err != nil {
		t.Fatal(err)
	}
	if chat.Unread != 0 || !chat.Pinned || !chat.Archived || !chat.Muted {
		t.Fatalf("local state overwritten: %+v", chat)
	}
}

func TestHistoryAppliesToNewChat(t *testing.T) {
	s, e := historyHarness(t)
	jid := types.NewJID("456", types.DefaultUserServer)
	e.Handle(fullHistory(historyConversation(
		jid.String(), 7, 1, false, uint64(time.Now().Add(time.Hour).Unix()), webMessage("h1", 100),
	)))
	chat, err := s.Get(jid.String())
	if err != nil {
		t.Fatal(err)
	}
	if chat.Unread != 7 || !chat.Pinned || chat.Archived || !chat.Muted {
		t.Fatalf("history state not applied: %+v", chat)
	}
}

func TestHistoryAppliesWhenNewerThanLocalActivity(t *testing.T) {
	s, e := historyHarness(t)
	jid := types.NewJID("789", types.DefaultUserServer)
	if _, err := s.Update(jid.String(), func(chat *store.Chat) {
		chat.Unread = 1
		chat.LocalActivity = 100
	}); err != nil {
		t.Fatal(err)
	}
	e.Handle(fullHistory(historyConversation(
		jid.String(), 3, 1, false, 0, webMessage("h2", 500),
	)))
	chat, err := s.Get(jid.String())
	if err != nil {
		t.Fatal(err)
	}
	if chat.Unread != 3 || !chat.Pinned {
		t.Fatalf("newer history not applied: %+v", chat)
	}
}
