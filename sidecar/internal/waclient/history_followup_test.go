package waclient

import (
	"context"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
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

func TestMessagesOlderWaitsSlotOrTimesOut(t *testing.T) {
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
	<-historySlots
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
