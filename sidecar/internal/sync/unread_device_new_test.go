package sync

import (
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"testing"
	"time"
	"whatsapp-app/sidecar/internal/store"
)

func TestReadFromOwnDevicePartial(t *testing.T) {
	for _, chat := range []types.JID{v2Ana, v2AnaLID, v2Group} {
		t.Run(chat.String(), func(t *testing.T) {
			s, e, seen := v2Engine(t)
			canonical := e.Canonical(chat)
			for _, id := range []string{"a", "b", "c"} {
				v2In(e, canonical, v2Ana, id, v2At(int64(id[0])), v2Text(id))
			}
			*seen = nil
			e.Handle(&events.Receipt{MessageSource: types.MessageSource{Chat: chat, Sender: v2Me, IsFromMe: true, IsGroup: chat.Server == types.GroupServer}, Type: types.ReceiptTypeRead, MessageIDs: []types.MessageID{"b"}})
			v2Unread(t, s, canonical, 1)
			found := false
			for _, ev := range *seen {
				if ev.name == "chat_upsert" {
					found = true
				}
			}
			if !found {
				t.Fatal("falta chat_upsert")
			}
		})
	}
}

func TestHistoryOwnMessageCapsUnread(t *testing.T) {
	s, e := historyHarness(t)
	own := webMessage("own", 200)
	own.Key.FromMe = proto.Bool(true)
	h := historyConversation(v2Ana.String(), 62, 0, false, 0, webMessage("old", 100), own, webMessage("new", 300))
	e.Handle(fullHistory(h))
	v2Unread(t, s, v2Ana, 1)
}

func TestOwnReadDoesNotMarkOutgoingOrPeerReadUnread(t *testing.T) {
	s, e, _ := v2Engine(t)
	v2In(e, v2Ana, v2Ana, "incoming", v2At(10), v2Text("hola"))
	pending := "sent"
	if err := s.PutMessage(store.Message{ID: "outgoing", ChatJID: v2Ana.String(), FromMe: true, Kind: "text", Timestamp: v2At(20), Status: &pending}); err != nil {
		t.Fatal(err)
	}
	e.Handle(&events.Receipt{MessageSource: types.MessageSource{Chat: v2Ana, Sender: v2Me, IsFromMe: true}, Type: types.ReceiptTypeRead, MessageIDs: []types.MessageID{"outgoing"}})
	if got := v2Msg(t, s, v2Ana, "outgoing").Status; got == nil || *got != "sent" {
		t.Fatalf("estado propio=%v", got)
	}
	if receipts, err := s.Receipts(v2Ana.String(), "outgoing"); err != nil || len(receipts) != 0 {
		t.Fatalf("recibos propios=%v error=%v", receipts, err)
	}
	e.Handle(&events.Receipt{MessageSource: types.MessageSource{Chat: v2Ana, Sender: v2Ana}, Type: types.ReceiptTypeRead, MessageIDs: []types.MessageID{"incoming", "outgoing"}})
	v2Unread(t, s, v2Ana, 1)
	if got := v2Msg(t, s, v2Ana, "outgoing").Status; got == nil || *got != "read" {
		t.Fatalf("estado ajeno=%v", got)
	}
}

func TestOwnReadMarksStatusSeen(t *testing.T) {
	s, e, _ := v2Engine(t)
	now := time.Now()
	for _, id := range []string{"ownread", "selfread", "peerread"} {
		if err := s.PutStatus(v2Ana.String(), "Ana", store.StatusItem{ID: id, Timestamp: now.Unix(), Kind: "text"}, nil, now); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		id   string
		own  bool
		kind types.ReceiptType
	}{{"ownread", true, types.ReceiptTypeRead}, {"selfread", true, types.ReceiptTypeReadSelf}, {"peerread", false, types.ReceiptTypeRead}} {
		e.Handle(&events.Receipt{MessageSource: types.MessageSource{Chat: types.StatusBroadcastJID, Sender: v2Me, IsFromMe: tc.own}, MessageSender: v2AnaLID, Type: tc.kind, MessageIDs: []types.MessageID{tc.id}})
		item, _, err := s.Status(v2Ana.String(), tc.id)
		if err != nil || item.Viewed != tc.own {
			t.Fatalf("%s viewed=%v err=%v", tc.id, item.Viewed, err)
		}
	}
}

func TestHistoryPreservesManualUnread(t *testing.T) {
	s, e := historyHarness(t)
	e.Handle(&events.MarkChatAsRead{JID: v2Ana, Action: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(false)}})
	own := webMessage("own", 200)
	own.Key.FromMe = proto.Bool(true)
	e.Handle(fullHistory(historyConversation(v2Ana.String(), 62, 0, false, 0, webMessage("old", 100), own)))
	v2Unread(t, s, v2Ana, 1)
}
