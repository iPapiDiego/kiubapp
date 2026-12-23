package sync

import (
	"encoding/json"
	"fmt"
	"runtime"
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

func webText(id string, ts uint64, text string) *waWeb.WebMessageInfo {
	return &waWeb.WebMessageInfo{
		Key:              &waCommon.MessageKey{ID: proto.String(id), FromMe: proto.Bool(false)},
		MessageTimestamp: proto.Uint64(ts),
		Message:          &waE2E.Message{Conversation: proto.String(text)},
	}
}

func historyConversationWith(id string, messages ...*waWeb.WebMessageInfo) *waHistorySync.Conversation {
	h := &waHistorySync.Conversation{ID: proto.String(id), Name: proto.String("Chat"), UnreadCount: proto.Uint32(1)}
	for _, m := range messages {
		h.Messages = append(h.Messages, &waHistorySync.HistorySyncMsg{Message: m})
	}
	return h
}

func historyEvent(typ waHistorySync.HistorySync_HistorySyncType, progress uint32, convs ...*waHistorySync.Conversation) *events.HistorySync {
	return &events.HistorySync{Data: &waHistorySync.HistorySync{
		SyncType: typ.Enum(), Progress: proto.Uint32(progress), Conversations: convs,
	}}
}

func TestHistoryBatchOrderRepeatedAndNoPerMessageEvents(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	var eventsSeen []string
	var upserts int
	e := &Engine{Store: s, Emit: func(name string, _ any) {
		eventsSeen = append(eventsSeen, name)
		if name == "message_upsert" {
			upserts++
		}
	}}
	block := historyEvent(waHistorySync.HistorySync_RECENT, 50, historyConversationWith("123@s.whatsapp.net",
		webText("new", 300, "nuevo"), webText("old", 100, "viejo"), webText("mid", 200, "medio")))
	e.Handle(block)
	e.Handle(block)
	page, err := s.ListMessages("123@s.whatsapp.net", 100, nil)
	if err != nil || len(page.Messages) != 3 {
		t.Fatalf("messages = %d, %v", len(page.Messages), err)
	}
	if page.Messages[0].ID != "old" || page.Messages[2].ID != "new" {
		t.Fatalf("order wrong: %+v", page.Messages)
	}
	chat, err := s.Get("123@s.whatsapp.net")
	if err != nil || chat.Last == nil || chat.Last.ID != "new" || chat.Last.Preview != "nuevo" || chat.Unread != 1 {
		t.Fatalf("chat state = %+v, %v", chat, err)
	}
	if upserts > 2 {
		t.Fatalf("expected at most one message event per chat/block: %d (%v)", upserts, eventsSeen)
	}
	if len(eventsSeen) == 0 {
		t.Fatal("expected chat/sync notices")
	}
}

func TestHistoryDoesNotOverwriteLocalMessageState(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	e := &Engine{Store: s, Emit: func(string, any) {}}
	chat := "123@s.whatsapp.net"
	edited := "local editado"
	status := "read"
	if err := s.PutMessage(store.Message{ID: "m1", ChatJID: chat, Timestamp: 100, Kind: "text", Text: &edited, Edited: true, FromMe: true, Status: &status, Starred: true}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutMessage(store.Message{ID: "m2", ChatJID: chat, Timestamp: 50, Kind: "deleted"}); err != nil {
		t.Fatal(err)
	}
	old := "old"
	remote := webText("m1", 100, old)
	remote.Starred = proto.Bool(false)
	e.Handle(historyEvent(waHistorySync.HistorySync_RECENT, 100, historyConversationWith(chat, remote, webText("m2", 50, "resucitar"))))
	m1, err := s.GetMessage(chat, "m1")
	if err != nil || m1.Text == nil || *m1.Text != edited || !m1.Edited || !m1.Starred || m1.Status == nil || *m1.Status != "read" {
		t.Fatalf("history overwrote local m1: %+v, %v", m1, err)
	}
	m2, err := s.GetMessage(chat, "m2")
	if err != nil || m2.Kind != "deleted" {
		t.Fatalf("history resurrected deleted m2: %+v, %v", m2, err)
	}
}

func TestHistoryOnDemandCanonicalLIDAndWaiter(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	pn := types.NewJID("123", types.DefaultUserServer)
	lid := types.NewJID("123", types.HiddenUserServer)
	e := &Engine{Store: s, Emit: func(string, any) {}}
	e.ResolvePN = func(j types.JID) types.JID {
		if j == lid {
			return pn
		}
		return types.JID{}
	}
	if _, err = s.Update(pn.String(), func(c *store.Chat) {
		c.Unread = 5
		c.Last = &store.Last{ID: "keep", Timestamp: 500, Preview: "actual", FromMe: false}
	}); err != nil {
		t.Fatal(err)
	}
	waiter, cancel := e.ExpectOnDemand(pn.String())
	defer cancel()
	e.Handle(&events.HistorySync{Data: &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_ON_DEMAND.Enum(),
		Progress: proto.Uint32(0),
		Conversations: []*waHistorySync.Conversation{
			historyConversationWith(lid.String(), webText("hist-old", 100, "antiguo")),
		},
	}})
	select {
	case <-waiter:
	case <-time.After(time.Second):
		t.Fatal("ON_DEMAND waiter not notified")
	}
	m, err := s.GetMessage(pn.String(), "hist-old")
	if err != nil || m.OriginalChatJID != lid.String() {
		t.Fatalf("LID message not stored under canonical chat: %+v, %v", m, err)
	}
	chat, err := s.Get(pn.String())
	if err != nil || chat.Unread != 5 || chat.Last == nil || chat.Last.ID != "keep" {
		t.Fatalf("ON_DEMAND changed chat state: %+v, %v", chat, err)
	}
}

func TestHistoryProgressPhasesMonotonicNoiseAndStall(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	type progress struct {
		Phase   string `json:"phase"`
		Percent int    `json:"percent"`
		Chats   int    `json:"chats"`
	}
	seen := make(chan progress, 20)
	e := &Engine{Store: s, historyStall: 25 * time.Millisecond, Emit: func(name string, data any) {
		if name != "sync_progress" {
			return
		}
		raw, _ := json.Marshal(data)
		var v progress
		_ = json.Unmarshal(raw, &v)
		seen <- v
	}}
	e.Handle(historyEvent(waHistorySync.HistorySync_RECENT, 40,
		historyConversationWith("1@s.whatsapp.net"), historyConversationWith("2@s.whatsapp.net")))
	first := <-seen
	if first.Phase != "syncing" || first.Percent != 40 || first.Chats != 2 {
		t.Fatalf("first progress = %+v", first)
	}
	e.Handle(historyEvent(waHistorySync.HistorySync_INITIAL_BOOTSTRAP, 25,
		historyConversationWith("2@s.whatsapp.net"), historyConversationWith("3@s.whatsapp.net")))
	second := <-seen
	if second.Percent != 40 || second.Chats != 3 {
		t.Fatalf("progress regressed or chats wrong: %+v", second)
	}
	e.Handle(&events.HistorySync{Data: &waHistorySync.HistorySync{SyncType: waHistorySync.HistorySync_PUSH_NAME.Enum(), Progress: proto.Uint32(0)}})
	select {
	case got := <-seen:
		t.Fatalf("non-initial block emitted progress: %+v", got)
	case <-time.After(10 * time.Millisecond):
	}
	select {
	case stalled := <-seen:
		if stalled.Phase != "stalled" || stalled.Percent != 40 || stalled.Chats != 3 {
			t.Fatalf("stalled event = %+v", stalled)
		}
	case <-time.After(time.Second):
		t.Fatal("stall event missing")
	}
	e.Handle(historyEvent(waHistorySync.HistorySync_FULL, 100))
	completed := <-seen
	if completed.Phase != "complete" || completed.Percent != 100 {
		t.Fatalf("complete event = %+v", completed)
	}
	select {
	case extra := <-seen:
		t.Fatalf("unexpected progress after complete: %+v", extra)
	case <-time.After(60 * time.Millisecond):
	}
}

func TestHistoryFiftyThousandSyntheticMessages(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	e := &Engine{Store: s, Emit: func(string, any) {}}
	const chats = 100
	const perChat = 500
	convs := make([]*waHistorySync.Conversation, 0, chats)
	for c := 0; c < chats; c++ {
		msgs := make([]*waWeb.WebMessageInfo, 0, perChat)
		for i := 0; i < perChat; i++ {
			id := fmt.Sprintf("c%03d-m%03d", c, i)
			msgs = append(msgs, webText(id, uint64(1000000+i), "mensaje sintetico de historial"))
		}
		convs = append(convs, historyConversationWith(fmt.Sprintf("120363%09d@g.us", c), msgs...))
	}
	event := historyEvent(waHistorySync.HistorySync_FULL, 100, convs...)
	runtime.GC()
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	start := time.Now()
	e.Handle(event)
	elapsed := time.Since(start)
	runtime.ReadMemStats(&after)
	t.Logf("50k synthetic history: %d messages in %s, heap_alloc=%d KiB, total_alloc=%d KiB",
		chats*perChat, elapsed, (after.HeapAlloc-before.HeapAlloc)/1024, (after.TotalAlloc-before.TotalAlloc)/1024)
	if enforceHistoryTimeLimit && elapsed > 30*time.Second {
		t.Fatalf("too slow: %s", elapsed)
	}
	chat, err := s.Get("120363000000000@g.us")
	if err != nil || chat.Last == nil || chat.Last.ID != "c000-m499" {
		t.Fatalf("last message after 50k missing: %+v, %v", chat, err)
	}
}
