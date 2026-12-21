package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

type capturedEvent struct {
	name string
	data map[string]any
}

func captureEngine(t *testing.T, configure func(*store.Chat)) (*store.Store, *Engine, *[]capturedEvent) {
	t.Helper()
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	seen := &[]capturedEvent{}
	en := &Engine{Store: s, Emit: func(name string, value any) {
		data, _ := value.(map[string]any)
		*seen = append(*seen, capturedEvent{name: name, data: data})
	}}
	jid := types.NewJID("123", types.DefaultUserServer)
	if configure != nil {
		if _, err = s.Update(jid.String(), configure); err != nil {
			t.Fatal(err)
		}
	}
	return s, en, seen
}

func lastMessageEvent(events []capturedEvent) capturedEvent {
	for i := len(events) - 1; i >= 0; i-- {
		if events[i].name == "message_upsert" {
			return events[i]
		}
	}
	return capturedEvent{}
}

func TestLiveMessageEventMarksLiveAndChatState(t *testing.T) {
	s, en, seen := captureEngine(t, func(c *store.Chat) {
		c.Name = "Ana"
		c.Kind = "direct"
	})
	jid := types.NewJID("123", types.DefaultUserServer)
	en.Handle(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, Sender: jid}, ID: "m1", Timestamp: time.Unix(1, 0)}, Message: &waE2E.Message{Conversation: proto.String("hola")}})
	live := lastMessageEvent(*seen)
	if live.name != "message_upsert" || live.data["live"] != true || live.data["muted"] != false || live.data["archived"] != false || live.data["chat_name"] != "Ana" || live.data["chat_kind"] != "direct" || live.data["preview"] != "hola" {
		t.Fatalf("evento en vivo inesperado: %+v", live)
	}
	if _, err := s.Update(jid.String(), func(c *store.Chat) {
		c.Muted = true
		c.Archived = true
	}); err != nil {
		t.Fatal(err)
	}
	en.Handle(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, Sender: jid}, ID: "m2", Timestamp: time.Unix(2, 0)}, Message: &waE2E.Message{Conversation: proto.String("otro")}})
	muted := lastMessageEvent(*seen)
	if muted.data["muted"] != true || muted.data["archived"] != true || muted.data["live"] != true {
		t.Fatalf("metadatos del chat ausentes: %+v", muted)
	}
}

func TestHistoryMessageIsNotLive(t *testing.T) {
	_, en, seen := captureEngine(t, nil)
	en.Handle(&events.HistorySync{Data: &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_FULL.Enum(),
		Progress: proto.Uint32(100),
		Conversations: []*waHistorySync.Conversation{{
			ID: proto.String("123@s.whatsapp.net"),
			Messages: []*waHistorySync.HistorySyncMsg{{
				Message: webMessage("h1", 100),
			}},
		}},
	}})
	history := lastMessageEvent(*seen)
	if history.name != "message_upsert" || history.data["live"] != false {
		t.Fatalf("el historial no debe marcarse como en vivo: %+v", history)
	}
}

func TestEditsAndReactionsDoNotEmitLiveMessages(t *testing.T) {
	_, en, seen := captureEngine(t, nil)
	jid := types.NewJID("123", types.DefaultUserServer)
	info := types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, Sender: jid}, ID: "m1", Timestamp: time.Unix(1, 0)}
	en.persistLive(info, &waE2E.Message{Conversation: proto.String("hola")}, false)
	before := len(*seen)
	en.Handle(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, Sender: jid}, ID: "r1", Timestamp: time.Unix(2, 0)}, Message: &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: &waCommon.MessageKey{ID: proto.String("m1")}, Text: proto.String("👍")}}})
	if len(*seen) != before+1 || (*seen)[len(*seen)-1].name != "reaction" {
		t.Fatalf("la reacción no debe emitir mensaje: %+v", (*seen)[before:])
	}
	en.Handle(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, Sender: jid}, ID: "e1", Timestamp: time.Unix(3, 0)}, Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(), Key: &waCommon.MessageKey{ID: proto.String("m1")}, EditedMessage: &waE2E.Message{Conversation: proto.String("editado")}}}})
	edited := lastMessageEvent(*seen)
	if edited.data["live"] != false {
		t.Fatalf("la edición no debe marcarse como en vivo: %+v", edited)
	}
}
