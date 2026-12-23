package waclient

import (
	"context"
	"errors"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

func notificationEvent(id string, fromMe bool) *events.Message {
	return &events.Message{
		Info: types.MessageInfo{ID: id, MessageSource: types.MessageSource{IsFromMe: fromMe}},
		Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
			HistorySyncNotification: &waE2E.HistorySyncNotification{
				SyncType: waE2E.HistorySyncType_RECENT.Enum(), DirectPath: proto.String("/p"),
			},
		}},
	}
}

func resumeBlock() *waHistorySync.HistorySync {
	return &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_RECENT.Enum(), Progress: proto.Uint32(30),
		Conversations: []*waHistorySync.Conversation{{
			ID: proto.String("34600000001@s.whatsapp.net"),
			Messages: []*waHistorySync.HistorySyncMsg{{Message: &waWeb.WebMessageInfo{
				Key:              &waCommon.MessageKey{ID: proto.String("m1")},
				MessageTimestamp: proto.Uint64(100),
				Message:          &waE2E.Message{Conversation: proto.String("hola")},
			}}},
		}},
	}
}

func pendingCount(c *Client) int {
	list, _ := c.chats.PendingHistory()
	return len(list)
}

func TestNotificationSurvivesFailureAndRestart(t *testing.T) {
	dir := t.TempDir()
	c, err := Open(dir, func(string, any) {})
	if err != nil {
		t.Fatal(err)
	}
	c.client = &historyFake{connected: true}
	receipts := make(chan string, 4)
	storedBeforeReceipt := false
	c.historyReceipt = func(_ context.Context, id string) {
		storedBeforeReceipt = pendingCount(c) == 1
		receipts <- id
	}
	c.historyDownload = func(context.Context, *waE2E.HistorySyncNotification) (*waHistorySync.HistorySync, error) {
		return nil, errors.New("app closing")
	}
	c.onConnectionEvent(1, notificationEvent("n1", true))
	select {
	case <-receipts:
	case <-time.After(time.Second):
		t.Fatal("no receipt")
	}
	if !storedBeforeReceipt {
		t.Fatal("receipt sent before persisting")
	}
	waitFor(t, func() bool {
		c.historyMu.Lock()
		defer c.historyMu.Unlock()
		return !c.historyDraining
	})
	if pendingCount(c) != 1 {
		t.Fatal("failed download lost the notification")
	}
	c.Close()

	c, err = Open(dir, func(string, any) {})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	c.client = &historyFake{connected: true}
	c.historyDownload = func(_ context.Context, n *waE2E.HistorySyncNotification) (*waHistorySync.HistorySync, error) {
		if n.GetDirectPath() != "/p" {
			return nil, errors.New("notification not restored")
		}
		return resumeBlock(), nil
	}
	c.drainHistory()
	waitFor(t, func() bool { return pendingCount(c) == 0 })
	page, err := c.chats.ListMessages("34600000001@s.whatsapp.net", 50, nil)
	if err != nil || len(page.Messages) != 1 {
		t.Fatalf("messages = %d %v", len(page.Messages), err)
	}
}

func TestForeignNotificationIsIgnored(t *testing.T) {
	c := historyClient(t, &historyFake{connected: true})
	c.onConnectionEvent(1, notificationEvent("n1", false))
	if pendingCount(c) != 0 {
		t.Fatal("stored a notification that is not ours")
	}
}

func TestRelinkOfferedOnlyAfterIdleConnectedTime(t *testing.T) {
	c := historyClient(t, &historyFake{connected: true})
	c.state = "connected"
	offer := func() bool { return c.StatusData()["history_offer"].(bool) }
	waiting := func() bool { return c.StatusData()["history_waiting"].(bool) }
	c.historyTick(29 * time.Minute)
	if offer() || !waiting() {
		t.Fatal("offered too early")
	}
	c.state = "disconnected"
	c.historyTick(time.Hour)
	if offer() {
		t.Fatal("disconnected time counted")
	}
	c.state = "connected"
	c.historyTick(time.Minute)
	if !offer() || waiting() {
		t.Fatal("not offered after 30 minutes")
	}
	if err := c.chats.PutPendingHistory("n1", []byte{}); err != nil {
		t.Fatal(err)
	}
	if offer() {
		t.Fatal("offered with blocks still pending")
	}
	_ = c.chats.DeletePendingHistory("n1")
	if err := c.chats.SetHistoryState("complete"); err != nil {
		t.Fatal(err)
	}
	if offer() || waiting() {
		t.Fatal("complete history still waiting")
	}
}
