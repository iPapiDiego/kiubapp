package waclient

import (
	"context"
	"errors"
	"strconv"
	"sync"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waCompanionReg"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	wastore "go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

type historyFake struct {
	fakeConnection
	mu         sync.Mutex
	connected  bool
	sends      []string
	sendFn     func(context.Context, *waE2E.Message) error
	newsletter func(context.Context, types.JID, int, int) ([]*types.NewsletterMessage, error)
	lastBefore int
	lastCount  int
}

func (f *historyFake) isConnected() bool { return f.connected }
func (f *historyFake) sendPeerMessage(ctx context.Context, msg *waE2E.Message) error {
	req := msg.GetProtocolMessage().GetPeerDataOperationRequestMessage().GetHistorySyncOnDemandRequest()
	chat := ""
	if req != nil {
		chat = req.GetChatJID()
	}
	f.mu.Lock()
	f.sends = append(f.sends, chat)
	fn := f.sendFn
	f.mu.Unlock()
	if fn != nil {
		return fn(ctx, msg)
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return nil
}
func (f *historyFake) newsletterMessages(ctx context.Context, jid types.JID, before int, count int) ([]*types.NewsletterMessage, error) {
	f.mu.Lock()
	f.lastBefore, f.lastCount = before, count
	fn := f.newsletter
	f.mu.Unlock()
	if fn != nil {
		return fn(ctx, jid, before, count)
	}
	return nil, nil
}
func (f *historyFake) sent() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.sends...)
}

func historyClient(t *testing.T, f *historyFake) *Client {
	t.Helper()
	c, err := Open(t.TempDir(), func(string, any) {})
	if err != nil {
		t.Fatal(err)
	}
	c.client = f
	t.Cleanup(c.Close)
	return c
}

func putAnchor(t *testing.T, c *Client, m store.Message) {
	t.Helper()
	if err := c.chats.PutMessage(m); err != nil {
		t.Fatal(err)
	}
}

func onDemandBlock(chat string, ts uint64, id, text string) *events.HistorySync {
	return &events.HistorySync{Data: &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_ON_DEMAND.Enum(),
		Conversations: []*waHistorySync.Conversation{{
			ID: proto.String(chat),
			Messages: []*waHistorySync.HistorySyncMsg{{
				Message: &waWeb.WebMessageInfo{
					Key:              &waCommon.MessageKey{ID: proto.String(id)},
					MessageTimestamp: proto.Uint64(ts),
					Message:          &waE2E.Message{Conversation: proto.String(text)},
				},
			}},
		}},
	}}
}

func TestMessagesOlderUsesLIDAndReturnsNewPage(t *testing.T) {
	f := &historyFake{connected: true}
	c := historyClient(t, f)
	pn := types.NewJID("123", types.DefaultUserServer)
	lid := types.NewJID("123", types.HiddenUserServer)
	c.syncer.ResolveLID = func(j types.JID) types.JID {
		if j == pn {
			return lid
		}
		return types.JID{}
	}
	c.syncer.ResolvePN = func(j types.JID) types.JID {
		if j == lid {
			return pn
		}
		return types.JID{}
	}
	putAnchor(t, c, store.Message{ID: "a1", ChatJID: pn.String(), SenderJID: pn.String(), Timestamp: 100, Kind: "text"})
	f.sendFn = func(_ context.Context, msg *waE2E.Message) error {
		req := msg.GetProtocolMessage().GetPeerDataOperationRequestMessage().GetHistorySyncOnDemandRequest()
		if req.GetChatJID() != lid.String() || req.GetOldestMsgID() != "a1" || req.GetOnDemandMsgCount() != 50 {
			t.Fatalf("request = %+v", req)
		}
		c.syncer.Handle(onDemandBlock(lid.String(), 50, "hist-old", "antiguo"))
		return nil
	}
	raw, err := c.messagesOlder(context.Background(), pn)
	if err != nil {
		t.Fatal(err)
	}
	res := raw.(OlderResult)
	if res.Status != "ok" || len(res.Messages) != 1 || res.Messages[0].ID != "hist-old" {
		t.Fatalf("older result = %+v", res)
	}
	stored, err := c.chats.GetMessage(pn.String(), "hist-old")
	if err != nil || stored.OriginalChatJID != lid.String() {
		t.Fatalf("stored = %+v, %v", stored, err)
	}
}

func TestMessagesOlderOfflineNoAnchorTimeoutAndCancel(t *testing.T) {
	f := &historyFake{connected: true}
	c := historyClient(t, f)
	pn := types.NewJID("123", types.DefaultUserServer)
	raw, err := c.messagesOlder(context.Background(), pn)
	if err != nil || raw.(OlderResult).Status != "no_anchor" {
		t.Fatalf("no anchor = %+v, %v", raw, err)
	}
	putAnchor(t, c, store.Message{ID: "a1", ChatJID: pn.String(), Timestamp: 100, Kind: "text"})
	f.connected = false
	raw, err = c.messagesOlder(context.Background(), pn)
	if err != nil || raw.(OlderResult).Status != "offline" || len(f.sent()) != 0 {
		t.Fatalf("offline = %+v, %v, sends=%v", raw, err, f.sent())
	}
	f.connected = true
	c.olderTimeout = 25 * time.Millisecond
	start := time.Now()
	raw, err = c.messagesOlder(context.Background(), pn)
	if err != nil || raw.(OlderResult).Status != "timeout" || time.Since(start) > time.Second {
		t.Fatalf("timeout = %+v, %v", raw, err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err = c.messagesOlder(ctx, pn); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancel err = %v", err)
	}
}

func TestMessagesOlderChannelUsesNewsletterMessages(t *testing.T) {
	f := &historyFake{connected: true}
	c := historyClient(t, f)
	channel := types.NewJID("55", types.NewsletterServer)
	putAnchor(t, c, store.Message{ID: "ch-anchor", ChatJID: channel.String(), Timestamp: 100, Kind: "text", ServerID: 500})
	f.newsletter = func(_ context.Context, jid types.JID, before int, count int) ([]*types.NewsletterMessage, error) {
		if jid != channel || before != 500 || count != 50 {
			t.Fatalf("newsletter params = %v %d %d", jid, before, count)
		}
		return []*types.NewsletterMessage{{
			MessageServerID: 400, MessageID: "ch-old", Timestamp: time.Unix(50, 0),
			Message: &waE2E.Message{Conversation: proto.String("canal antiguo")},
		}}, nil
	}
	raw, err := c.messagesOlder(context.Background(), channel)
	if err != nil {
		t.Fatal(err)
	}
	res := raw.(OlderResult)
	if res.Status != "ok" || len(res.Messages) != 1 || res.Messages[0].ID != "ch-old" || res.Messages[0].ServerID != 400 {
		t.Fatalf("channel older = %+v", res)
	}
	if len(f.sent()) != 0 {
		t.Fatal("channel request must not go to phone")
	}
}

func TestAutoHistoryWalksMoreThanTenChatsNewestFirst(t *testing.T) {
	f := &historyFake{connected: true}
	c := historyClient(t, f)
	for i := 0; i < 12; i++ {
		chat := types.NewJID(strconv.Itoa(1000+i), types.DefaultUserServer)
		addAnchorChat(t, c, chat, int64(100+i))
	}
	c.historyInterval = time.Millisecond
	c.historyAutoDelay = time.Millisecond
	c.olderTimeout = 2 * time.Millisecond
	c.startAutoHistory()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if len(f.sent()) >= 12 {
			break
		}
		time.Sleep(2 * time.Millisecond)
	}
	sent := f.sent()
	if len(sent) != 12 {
		t.Fatalf("auto history sent %d chats: %v", len(sent), sent)
	}
	if sent[0] != types.NewJID("1011", types.DefaultUserServer).String() {
		t.Fatalf("newest chat not first: %v", sent)
	}
}

func TestHistoryDevicePropsAndFetchGroupAssignedAtCreation(t *testing.T) {
	previousOs := wastore.DeviceProps.Os
	configureHistoryDeviceProps()
	props := wastore.DeviceProps
	if props.GetPlatformType() != waCompanionReg.DeviceProps_DESKTOP || !props.GetRequireFullSync() ||
		props.GetHistorySyncConfig().GetFullSyncDaysLimit() < 365 ||
		props.GetHistorySyncConfig().GetFullSyncSizeMbLimit() == 0 ||
		props.GetHistorySyncConfig().GetStorageQuotaMb() == 0 {
		t.Fatalf("history props = %+v", props)
	}
	if props.Os == nil || *props.Os != *previousOs {
		t.Fatalf("device name changed: %v", props.Os)
	}
	c, err := Open(t.TempDir(), func(string, any) {})
	if err != nil {
		t.Fatal(err)
	}
	if c.syncer.FetchGroup == nil {
		t.Fatal("FetchGroup not assigned at client creation")
	}
	c.Close()
	done := make(chan error, 1)
	go func() { _, err := c.syncer.FetchGroup(types.NewJID("1", types.GroupServer)); done <- err }()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("closed fetch err = %v", err)
		}
	case <-time.After(100 * time.Millisecond):
		t.Fatal("FetchGroup did not respect close")
	}
}
