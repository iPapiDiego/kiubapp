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

func TestControlMessagesKeepGroupPreviewAndOrder(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	e := Engine{Store: s, Emit: func(string, any) {}}
	group := types.NewJID("123", types.GroupServer)
	sender := types.NewJID("51912942303", types.DefaultUserServer)
	info := types.MessageInfo{
		MessageSource: types.MessageSource{Chat: group, Sender: sender, IsGroup: true},
		ID:            "real-1", Timestamp: time.Unix(100, 0), PushName: "  \u200b ",
	}
	e.Handle(&events.Message{Info: info, Message: &waE2E.Message{
		ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("hola grupo")},
	}})
	before, err := s.Get(group.String())
	if err != nil || before.Last == nil || before.Last.Preview != "hola grupo" || before.Unread != 1 {
		t.Fatal("initial group message")
	}
	if before.Name != "Grupo sin nombre" {
		t.Fatal("blank group name should fall back to Grupo sin nombre")
	}
	stored, err := s.GetMessage(group.String(), "real-1")
	if err != nil || stored.SenderName != "+51 912 942 303" {
		t.Fatal("blank sender name should fall back to formatted number")
	}
	react := &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{
		Key: &waCommon.MessageKey{ID: proto.String("real-1")}, Text: proto.String("👍"),
	}}
	e.Handle(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: group, Sender: sender, IsGroup: true}, ID: "r", Timestamp: time.Unix(300, 0)}, Message: react})
	edit := &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(), Key: &waCommon.MessageKey{ID: proto.String("real-1")},
		EditedMessage: &waE2E.Message{Conversation: proto.String("texto editado")},
	}}
	e.Handle(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: group, Sender: sender, IsGroup: true}, ID: "e", Timestamp: time.Unix(400, 0)}, Message: edit})
	ephemeral := &waE2E.Message{EphemeralMessage: &waE2E.FutureProofMessage{Message: react}}
	e.Handle(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: group, Sender: sender, IsGroup: true}, ID: "r2", Timestamp: time.Unix(500, 0)}, Message: ephemeral})
	e.Handle(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: group, Sender: sender, IsGroup: true}, ID: "p", Timestamp: time.Unix(600, 0)}, Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_EPHEMERAL_SETTING.Enum()}}})
	after, err := s.Get(group.String())
	if err != nil || after.Last == nil || after.Last.Preview != "hola grupo" || after.Last.Timestamp != 100 || after.Unread != 1 {
		t.Fatal("control messages changed preview, order or unread")
	}
	msg, err := s.GetMessage(group.String(), "real-1")
	if err != nil || msg.Text == nil || *msg.Text != "texto editado" {
		t.Fatal("edit did not update stored message")
	}
}

func historyChunk(messages ...*waWeb.WebMessageInfo) *events.HistorySync {
	blob := &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_RECENT.Enum(),
		Progress: proto.Uint32(100),
		Conversations: []*waHistorySync.Conversation{{
			ID: proto.String("123@g.us"), Name: proto.String("Grupo"), UnreadCount: proto.Uint32(1),
			Messages: []*waHistorySync.HistorySyncMsg{},
		}},
	}
	for _, message := range messages {
		blob.Conversations[0].Messages = append(blob.Conversations[0].Messages, &waHistorySync.HistorySyncMsg{Message: message})
	}
	return &events.HistorySync{Data: blob}
}

func TestHistoryIgnoresControlMessagesAsLast(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	e := Engine{Store: s, Emit: func(string, any) {}}
	web := func(id string, ts uint64, m *waE2E.Message) *waWeb.WebMessageInfo {
		return &waWeb.WebMessageInfo{
			Key:              &waCommon.MessageKey{ID: proto.String(id)},
			MessageTimestamp: proto.Uint64(ts),
			Message:          m,
		}
	}
	chunk := historyChunk(
		web("real", 100, &waE2E.Message{Conversation: proto.String("mensaje real")}),
		web("react", 500, &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: &waCommon.MessageKey{ID: proto.String("real")}, Text: proto.String("👍")}}),
		web("edit", 600, &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(), Key: &waCommon.MessageKey{ID: proto.String("real")}}}),
		web("poll", 400, &waE2E.Message{PollCreationMessage: &waE2E.PollCreationMessage{}}),
	)
	e.Handle(chunk)
	chat, err := s.Get("123@g.us")
	if err != nil || chat.Last == nil || chat.Last.ID != "poll" || chat.Last.Preview != "Encuesta" || chat.Unread != 1 {
		t.Fatal("history last/preview mismatch")
	}
}

func TestPreviewDeviceSentAndGroupTypes(t *testing.T) {
	if got := preview(&waE2E.Message{DeviceSentMessage: &waE2E.DeviceSentMessage{Message: &waE2E.Message{Conversation: proto.String("hola")}}}); got != "hola" {
		t.Fatal("deviceSent text")
	}
	if got := preview(&waE2E.Message{DeviceSentMessage: &waE2E.DeviceSentMessage{Message: &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("grupo")}}}}); got != "grupo" {
		t.Fatal("deviceSent extended")
	}
}
