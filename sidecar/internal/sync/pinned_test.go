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

func pinTestMessage(chat, sender types.JID, fromMe bool, id, target string, kind waE2E.PinInChatMessage_Type, duration *uint32) *events.Message {
	body := &waE2E.Message{PinInChatMessage: &waE2E.PinInChatMessage{
		Key:  &waCommon.MessageKey{ID: proto.String(target)},
		Type: kind.Enum(),
	}}
	if duration != nil {
		body.MessageContextInfo = &waE2E.MessageContextInfo{MessageAddOnDurationInSecs: duration}
	}
	return &events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: chat, Sender: sender, IsFromMe: fromMe, IsGroup: chat.Server == types.GroupServer},
			ID:            id, Timestamp: time.Unix(5000, 0),
		},
		Message: body,
	}
}

func pinnedEvent(t *testing.T, captured []capturedEvent) (int, capturedEvent) {
	t.Helper()
	count := 0
	var last capturedEvent
	for _, event := range captured {
		if event.name == "chat_pinned" {
			count++
			last = event
		}
	}
	return count, last
}

func assertPinnedEvent(t *testing.T, event capturedEvent, chat, id, preview string) {
	t.Helper()
	if event.name != "chat_pinned" || event.data["chat_jid"] != chat {
		t.Fatalf("event = %+v", event)
	}
	if id == "" {
		if event.data["pinned"] != nil {
			t.Fatalf("pinned should be nil: %+v", event.data)
		}
		return
	}
	pinned, ok := event.data["pinned"].(*store.PinnedMessage)
	if !ok || pinned.ID != id || pinned.Preview != preview {
		t.Fatalf("pinned = %#v", event.data["pinned"])
	}
}

func TestLivePinLifecycleAndAuthorization(t *testing.T) {
	s, e, seen := captureEngine(t, nil)
	peer := types.NewJID("123", types.DefaultUserServer)
	stranger := types.NewJID("999", types.DefaultUserServer)
	text := "hola"
	live := &events.Message{
		Info:    types.MessageInfo{MessageSource: types.MessageSource{Chat: peer, Sender: peer}, ID: "m1", Timestamp: time.Unix(100, 0)},
		Message: &waE2E.Message{Conversation: proto.String(text)},
	}
	e.Handle(live)
	before, err := s.Get(peer.String())
	if err != nil || before.Last == nil {
		t.Fatal("message missing")
	}
	*seen = (*seen)[:0]
	e.Handle(pinTestMessage(peer, peer, false, "pin1", "m1", waE2E.PinInChatMessage_PIN_FOR_ALL, nil))
	count, event := pinnedEvent(t, *seen)
	if count != 1 {
		t.Fatalf("chat_pinned count = %d", count)
	}
	assertPinnedEvent(t, event, peer.String(), "m1", "hola")
	after, _ := s.Get(peer.String())
	if after.Last.ID != before.Last.ID || after.Last.Timestamp != before.Last.Timestamp || after.Unread != before.Unread {
		t.Fatalf("pin changed chat last/unread: %+v", after)
	}
	page, err := s.ListMessages(peer.String(), 10, nil)
	if err != nil || page.Pinned == nil || page.Pinned.ID != "m1" || page.Pinned.Preview != "hola" {
		t.Fatalf("messages pinned = %+v, %v", page.Pinned, err)
	}
	*seen = (*seen)[:0]
	e.Handle(pinTestMessage(peer, stranger, false, "pin2", "m1", waE2E.PinInChatMessage_PIN_FOR_ALL, nil))
	if count, _ := pinnedEvent(t, *seen); count != 0 {
		t.Fatal("stranger pinned direct chat")
	}
	e.Handle(pinTestMessage(peer, peer, false, "pin3", "missing", waE2E.PinInChatMessage_PIN_FOR_ALL, nil))
	if count, _ := pinnedEvent(t, *seen); count != 0 {
		t.Fatal("missing message pinned")
	}
	*seen = (*seen)[:0]
	e.Handle(pinTestMessage(peer, peer, true, "unpin1", "m1", waE2E.PinInChatMessage_UNPIN_FOR_ALL, nil))
	if count, event = pinnedEvent(t, *seen); count != 1 {
		t.Fatal("unpin event missing")
	}
	assertPinnedEvent(t, event, peer.String(), "", "")
	if page, _ := s.ListMessages(peer.String(), 10, nil); page.Pinned != nil {
		t.Fatal("unpin did not clear")
	}
	if _, err = s.Update(peer.String(), func(c *store.Chat) { c.Unread = 3 }); err != nil {
		t.Fatal(err)
	}
	e.Handle(pinTestMessage(peer, peer, false, "pin4", "m1", waE2E.PinInChatMessage_PIN_FOR_ALL, nil))
	*seen = (*seen)[:0]
	revoke := revokeEvent("m1", 6000)
	revoke.Info.Chat = peer
	revoke.Info.Sender = peer
	e.Handle(revoke)
	if count, event = pinnedEvent(t, *seen); count != 1 {
		t.Fatal("revoke did not clear pinned event")
	}
	assertPinnedEvent(t, event, peer.String(), "", "")
	if page, _ := s.ListMessages(peer.String(), 10, nil); page.Pinned != nil {
		t.Fatal("revoke kept pin")
	}
}

func TestGroupPinAndLastMetadata(t *testing.T) {
	s, e, seen := captureEngine(t, nil)
	group := types.NewJID("456", types.GroupServer)
	sender := types.NewJID("51912942303", types.DefaultUserServer)
	emit := func(id, text string, ts int64) {
		e.Handle(&events.Message{
			Info: types.MessageInfo{
				MessageSource: types.MessageSource{Chat: group, Sender: sender, IsGroup: true},
				ID:            id, Timestamp: time.Unix(ts, 0), PushName: "Ana",
			},
			Message: &waE2E.Message{Conversation: proto.String(text)},
		})
	}
	emit("g1", "hola grupo", 100)
	chat, err := s.Get(group.String())
	if err != nil || chat.Last == nil || chat.Last.Kind != "text" || chat.Last.SenderName != "Ana" || chat.Last.Duration != nil {
		t.Fatalf("live group last = %+v, %v", chat.Last, err)
	}
	*seen = (*seen)[:0]
	duration := uint32(120)
	e.Handle(pinTestMessage(group, sender, false, "pin1", "g1", waE2E.PinInChatMessage_PIN_FOR_ALL, &duration))
	count, event := pinnedEvent(t, *seen)
	if count != 1 {
		t.Fatal("group pin event missing")
	}
	assertPinnedEvent(t, event, group.String(), "g1", "hola grupo")
	after, _ := s.Get(group.String())
	if after.Unread != chat.Unread || after.Last.Timestamp != 100 {
		t.Fatal("group pin changed unread/last")
	}
	voice := &waE2E.Message{AudioMessage: &waE2E.AudioMessage{PTT: proto.Bool(true), Seconds: proto.Uint32(12)}}
	e.Handle(&events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: group, Sender: sender, IsGroup: true},
			ID:            "g2", Timestamp: time.Unix(200, 0), PushName: "Ana",
		},
		Message: voice,
	})
	chat, _ = s.Get(group.String())
	if chat.Last.Kind != "voice" || chat.Last.Duration == nil || *chat.Last.Duration != 12 || chat.Last.SenderName != "Ana" {
		t.Fatalf("voice last = %+v", chat.Last)
	}
	e.Handle(pinTestMessage(group, sender, true, "unpin", "g1", waE2E.PinInChatMessage_UNPIN_FOR_ALL, nil))
	if count, _ = pinnedEvent(t, *seen); count != 2 {
		t.Fatalf("group unpin event missing: %d", count)
	}

	direct := types.NewJID("777", types.DefaultUserServer)
	e.Handle(&events.Message{
		Info:    types.MessageInfo{MessageSource: types.MessageSource{Chat: direct, Sender: direct}, ID: "d1", Timestamp: time.Unix(300, 0), PushName: "Luis"},
		Message: &waE2E.Message{Conversation: proto.String("directo")},
	})
	dc, _ := s.Get(direct.String())
	if dc.Last.SenderName != "" || dc.Last.Kind != "text" {
		t.Fatalf("direct last = %+v", dc.Last)
	}
}

func TestHistoryPinAndLastMetadata(t *testing.T) {
	s, e, seen := captureEngine(t, func(c *store.Chat) {})
	group := types.NewJID("789", types.GroupServer)
	sender := types.NewJID("51912942303", types.DefaultUserServer)
	e.Name = func(jid types.JID) string {
		if jid.ToNonAD() == sender {
			return "Ana"
		}
		return ""
	}
	real := &waWeb.WebMessageInfo{
		Key:              &waCommon.MessageKey{ID: proto.String("h1")},
		MessageTimestamp: proto.Uint64(100),
		Participant:      proto.String(sender.String()),
		Message:          &waE2E.Message{AudioMessage: &waE2E.AudioMessage{PTT: proto.Bool(true), Seconds: proto.Uint32(5)}},
	}
	pin := &waWeb.WebMessageInfo{
		Key:              &waCommon.MessageKey{ID: proto.String("hp1")},
		MessageTimestamp: proto.Uint64(500),
		Participant:      proto.String(sender.String()),
		Message: &waE2E.Message{
			PinInChatMessage: &waE2E.PinInChatMessage{
				Key:  &waCommon.MessageKey{ID: proto.String("h1")},
				Type: waE2E.PinInChatMessage_PIN_FOR_ALL.Enum(),
			},
		},
	}
	blob := &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_RECENT.Enum(),
		Progress: proto.Uint32(100),
		Conversations: []*waHistorySync.Conversation{{
			ID:          proto.String(group.String()),
			Name:        proto.String("Grupo"),
			UnreadCount: proto.Uint32(4),
			Messages: []*waHistorySync.HistorySyncMsg{
				{Message: real},
				{Message: pin},
			},
		}},
	}
	*seen = (*seen)[:0]
	e.Handle(&events.HistorySync{Data: blob})
	chat, err := s.Get(group.String())
	if err != nil || chat.Last == nil || chat.Last.ID != "h1" || chat.Last.Timestamp != 100 || chat.Last.Kind != "voice" || chat.Last.Duration == nil || *chat.Last.Duration != 5 || chat.Last.SenderName != "Ana" || chat.Unread != 4 {
		t.Fatalf("history chat = %+v, %v", chat, err)
	}
	count, event := pinnedEvent(t, *seen)
	if count != 1 {
		t.Fatalf("history pin event missing: %d", count)
	}
	assertPinnedEvent(t, event, group.String(), "h1", "🎤 Nota de voz")
	page, err := s.ListMessages(group.String(), 10, nil)
	if err != nil || page.Pinned == nil || page.Pinned.ID != "h1" {
		t.Fatalf("history pinned = %+v, %v", page.Pinned, err)
	}
}
