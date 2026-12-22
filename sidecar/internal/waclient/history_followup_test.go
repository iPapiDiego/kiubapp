package waclient

import (
	"context"
	"strconv"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func drainHistorySlots() {
	for {
		select {
		case <-historySlots:
		default:
			return
		}
	}
}

func TestMessagesOlderSharesSameChatFlight(t *testing.T) {
	drainHistorySlots()
	t.Cleanup(drainHistorySlots)
	f := &historyFake{connected: true}
	c := historyClient(t, f)
	pn := types.NewJID("123", types.DefaultUserServer)
	putAnchor(t, c, store.Message{ID: "a1", ChatJID: pn.String(), Timestamp: 100, Kind: "text"})
	c.olderTimeout = 2 * time.Second
	started := make(chan struct{})
	release := make(chan struct{})
	f.sendFn = func(_ context.Context, _ *waE2E.Message) error {
		close(started)
		<-release
		c.syncer.Handle(onDemandBlock(pn.String(), 50, "old", "antiguo"))
		return nil
	}
	type result struct {
		out OlderResult
		err error
	}
	first := make(chan result, 1)
	go func() {
		raw, err := c.messagesOlder(context.Background(), pn)
		first <- result{raw.(OlderResult), err}
	}()
	<-started
	second := make(chan result, 1)
	go func() {
		raw, err := c.messagesOlder(context.Background(), pn)
		second <- result{raw.(OlderResult), err}
	}()
	select {
	case got := <-second:
		t.Fatalf("second returned before the shared response: %+v, %v", got.out, got.err)
	case <-time.After(25 * time.Millisecond):
	}
	close(release)
	for i := 0; i < 2; i++ {
		var got result
		select {
		case got = <-first:
		case got = <-second:
		case <-time.After(time.Second):
			t.Fatal("shared same-chat request timed out")
		}
		if got.err != nil || got.out.Status != "ok" || len(got.out.Messages) != 1 || got.out.Messages[0].ID != "old" {
			t.Fatalf("shared result = %+v, %v", got.out, got.err)
		}
	}
	if sends := f.sent(); len(sends) != 1 {
		t.Fatalf("same-chat concurrent requests sent %d times: %v", len(sends), sends)
	}
}

func TestMessagesOlderWaitsSlotOrTimesOutAndAutoYields(t *testing.T) {
	drainHistorySlots()
	t.Cleanup(drainHistorySlots)
	f := &historyFake{connected: true}
	c := historyClient(t, f)
	pn := types.NewJID("123", types.DefaultUserServer)
	putAnchor(t, c, store.Message{ID: "a1", ChatJID: pn.String(), Timestamp: 100, Kind: "text"})
	historySlots <- struct{}{}
	historySlots <- struct{}{}
	c.olderTimeout = 30 * time.Millisecond
	start := time.Now()
	raw, err := c.messagesOlder(context.Background(), pn)
	if err != nil || raw.(OlderResult).Status != "timeout" || time.Since(start) < 20*time.Millisecond || len(f.sent()) != 0 {
		t.Fatalf("full slots timeout = %+v, %v, elapsed=%s, sends=%v", raw, err, time.Since(start), f.sent())
	}
	if raw, err = c.requestOlder(context.Background(), pn, false); err != nil || raw.(OlderResult).Status != "busy" {
		t.Fatalf("auto with full slots = %+v, %v", raw, err)
	}
	c.historyMu.Lock()
	c.historyUserPending++
	c.historyMu.Unlock()
	<-historySlots
	if raw, err = c.requestOlder(context.Background(), pn, false); err != nil || raw.(OlderResult).Status != "busy" {
		t.Fatalf("auto with pending user = %+v, %v", raw, err)
	}
	c.historyMu.Lock()
	c.historyUserPending--
	c.historyMu.Unlock()
	historySlots <- struct{}{}
	c.olderTimeout = 200 * time.Millisecond
	f.sendFn = func(_ context.Context, _ *waE2E.Message) error {
		c.syncer.Handle(onDemandBlock(pn.String(), 50, "old", "antiguo"))
		return nil
	}
	go func() {
		time.Sleep(20 * time.Millisecond)
		<-historySlots
	}()
	start = time.Now()
	raw, err = c.messagesOlder(context.Background(), pn)
	if err != nil || raw.(OlderResult).Status != "ok" || time.Since(start) < 10*time.Millisecond {
		t.Fatalf("waited slot result = %+v, %v, elapsed=%s", raw, err, time.Since(start))
	}
}

func addAnchorChat(t *testing.T, c *Client, chat types.JID, activity int64) {
	t.Helper()
	if _, err := c.chats.Update(chat.String(), func(ch *store.Chat) {
		ch.Last = &store.Last{ID: "last", Timestamp: activity, Kind: "text"}
	}); err != nil {
		t.Fatal(err)
	}
	putAnchor(t, c, store.Message{ID: "anchor", ChatJID: chat.String(), Timestamp: 100, Kind: "text"})
}

func waitAutoIdle(t *testing.T, c *Client) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		c.historyMu.Lock()
		running := c.historyAutoRunning
		c.historyMu.Unlock()
		if !running {
			return
		}
		time.Sleep(2 * time.Millisecond)
	}
	t.Fatal("auto history did not stop")
}

func TestAutoHistoryConfigDelayGuardsAndSessionLimit(t *testing.T) {
	if historyAutoIntervalDefault != 10*time.Second || historyAutoDelayDefault != 60*time.Second || historyAutoSessionLimit != 40 {
		t.Fatalf("auto config = %s %s %d", historyAutoIntervalDefault, historyAutoDelayDefault, historyAutoSessionLimit)
	}
	drainHistorySlots()
	t.Cleanup(drainHistorySlots)
	f := &historyFake{connected: true}
	c := historyClient(t, f)
	addAnchorChat(t, c, types.NewJID("2001", types.DefaultUserServer), 10)
	c.historyAutoDelay = 150 * time.Millisecond
	c.historyInterval = time.Millisecond
	c.olderTimeout = time.Millisecond
	started := time.Now()
	c.startAutoHistory()
	time.Sleep(30 * time.Millisecond)
	if sends := f.sent(); len(sends) != 0 {
		t.Fatalf("auto sent before 60s delay: %v", sends)
	}
	deadline := time.Now().Add(2 * time.Second)
	for len(f.sent()) == 0 && time.Now().Before(deadline) {
		time.Sleep(3 * time.Millisecond)
	}
	if len(f.sent()) == 0 || time.Since(started) < 120*time.Millisecond {
		t.Fatalf("auto delay not respected: sends=%v elapsed=%s", f.sent(), time.Since(started))
	}
	waitAutoIdle(t, c)
	historySlotsDrainNow()

	f2 := &historyFake{connected: true}
	c2 := historyClient(t, f2)
	addAnchorChat(t, c2, types.NewJID("2002", types.DefaultUserServer), 10)
	if err := c2.chats.SetHistoryState("complete"); err != nil {
		t.Fatal(err)
	}
	c2.historyAutoDelay = time.Millisecond
	c2.historyInterval = time.Millisecond
	c2.olderTimeout = time.Millisecond
	c2.startAutoHistory()
	time.Sleep(30 * time.Millisecond)
	if sends := f2.sent(); len(sends) != 0 {
		t.Fatalf("auto ran with complete history: %v", sends)
	}

	f3 := &historyFake{connected: true}
	c3 := historyClient(t, f3)
	addAnchorChat(t, c3, types.NewJID("2003", types.DefaultUserServer), 10)
	c3.syncer.Handle(&events.HistorySync{Data: &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_RECENT.Enum(), Progress: proto.Uint32(10),
	}})
	if !c3.syncer.HistoryInProgress() {
		t.Fatal("initial history not marked in progress")
	}
	c3.historyAutoDelay = time.Millisecond
	c3.historyInterval = time.Millisecond
	c3.olderTimeout = time.Millisecond
	c3.startAutoHistory()
	time.Sleep(30 * time.Millisecond)
	if sends := f3.sent(); len(sends) != 0 {
		t.Fatalf("auto ran while initial history in progress: %v", sends)
	}

	f4 := &historyFake{connected: true}
	c4 := historyClient(t, f4)
	for i := 0; i < 45; i++ {
		addAnchorChat(t, c4, types.NewJID(strconv.Itoa(3000+i), types.DefaultUserServer), int64(100+i))
	}
	c4.historyAutoDelay = time.Millisecond
	c4.historyInterval = time.Millisecond
	c4.olderTimeout = 2 * time.Millisecond
	c4.startAutoHistory()
	deadline = time.Now().Add(3 * time.Second)
	for len(f4.sent()) < 40 && time.Now().Before(deadline) {
		time.Sleep(3 * time.Millisecond)
	}
	waitAutoIdle(t, c4)
	time.Sleep(20 * time.Millisecond)
	if sends := f4.sent(); len(sends) != 40 {
		t.Fatalf("auto session limit sent %d: %v", len(sends), sends)
	}
}

func historySlotsDrainNow() { drainHistorySlots() }

func TestAutoHistoryYieldsToUserRequest(t *testing.T) {
	drainHistorySlots()
	t.Cleanup(drainHistorySlots)
	f := &historyFake{connected: true}
	c := historyClient(t, f)
	a := types.NewJID("4001", types.DefaultUserServer)
	b := types.NewJID("4002", types.DefaultUserServer)
	putAnchor(t, c, store.Message{ID: "anchor", ChatJID: a.String(), Timestamp: 100, Kind: "text"})
	addAnchorChat(t, c, b, 200)
	c.olderTimeout = 2 * time.Second
	c.historyAutoDelay = 5 * time.Millisecond
	c.historyInterval = 5 * time.Millisecond
	userStarted := make(chan struct{})
	releaseUser := make(chan struct{})
	f.sendFn = func(_ context.Context, msg *waE2E.Message) error {
		req := msg.GetProtocolMessage().GetPeerDataOperationRequestMessage().GetHistorySyncOnDemandRequest()
		chat := req.GetChatJID()
		if chat == a.String() {
			close(userStarted)
			<-releaseUser
			c.syncer.Handle(onDemandBlock(a.String(), 50, "old-a", "antiguo"))
			return nil
		}
		c.syncer.Handle(onDemandBlock(b.String(), 50, "old-b", "antiguo"))
		return nil
	}
	userDone := make(chan error, 1)
	go func() {
		_, err := c.messagesOlder(context.Background(), a)
		userDone <- err
	}()
	<-userStarted
	c.startAutoHistory()
	time.Sleep(60 * time.Millisecond)
	if sends := f.sent(); len(sends) != 1 {
		t.Fatalf("auto did not yield while user pending: %v", sends)
	}
	close(releaseUser)
	select {
	case err := <-userDone:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("user request did not finish")
	}
	deadline := time.Now().Add(2 * time.Second)
	for len(f.sent()) < 2 && time.Now().Before(deadline) {
		time.Sleep(3 * time.Millisecond)
	}
	sends := f.sent()
	if len(sends) < 2 || sends[1] != b.String() {
		t.Fatalf("auto after user = %v", sends)
	}
	waitAutoIdle(t, c)
}
