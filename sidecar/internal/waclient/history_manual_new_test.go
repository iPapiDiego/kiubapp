package waclient

import (
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"testing"
	chatsync "whatsapp-app/sidecar/internal/sync"
)

func TestLocalMarkUnreadSurvivesOldHistory(t *testing.T) {
	c, jid := chatFixture(t)
	runChatAction(t, c, jid, "mark_unread", nil)
	e := &chatsync.Engine{Store: c.chats, Emit: func(string, any) {}}
	web := &waWeb.WebMessageInfo{Key: &waCommon.MessageKey{ID: proto.String("old")}, MessageTimestamp: proto.Uint64(100), Message: &waE2E.Message{Conversation: proto.String("old")}}
	h := &waHistorySync.Conversation{ID: proto.String(jid.String()), UnreadCount: proto.Uint32(0), Messages: []*waHistorySync.HistorySyncMsg{{Message: web}}}
	e.Handle(&events.HistorySync{Data: &waHistorySync.HistorySync{SyncType: waHistorySync.HistorySync_FULL.Enum(), Conversations: []*waHistorySync.Conversation{h}}})
	chat, err := c.chats.Get(jid.String())
	if err != nil || chat.Unread != 1 {
		t.Fatalf("unread=%d error=%v", chat.Unread, err)
	}
}
