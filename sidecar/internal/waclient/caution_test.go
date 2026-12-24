package waclient

import (
	"context"
	"errors"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

func TestForwardBatchStopsAtThirtySends(t *testing.T) {
	plain := store.Message{ID: "m"}
	for i := 0; i < maxForwardSends; i++ {
		if err := claimForward(plain, "cap", strconv.Itoa(i)); err != nil {
			t.Fatal(i, err)
		}
	}
	if err := claimForward(plain, "cap", "one-more"); !errors.Is(err, errForwardCap) {
		t.Fatal("the 31st send went out", err)
	}
}

func TestDisconnectionCutsWhatWasLeft(t *testing.T) {
	plain := store.Message{ID: "m"}
	if err := claimForward(plain, "cut", "a"); err != nil {
		t.Fatal(err)
	}
	cutForwardBatches()
	if err := claimForward(plain, "cut", "b"); !errors.Is(err, errForwardCut) {
		t.Fatal("reconnecting must not resume", err)
	}
}

func TestForwardOrderNeedsABatch(t *testing.T) {
	c := forwardClient(t)
	result := make(chan error, 1)
	c.BeginForward("forward_message", protocol.ForwardArgs{ChatJID: sourceChat, MessageID: "m", ToJID: destChat}, func(_ any, err error) { result <- err })
	if err := <-result; !errors.Is(err, errForwardCap) {
		t.Fatal(err)
	}
}

func TestGroupCacheSharesOneAnswerUntilTheGroupChanges(t *testing.T) {
	c := forwardClient(t)
	jid := types.NewJID("120363000000000001", types.GroupServer)
	var calls atomic.Int32
	release := make(chan struct{})
	fetch := func(context.Context, types.JID) (*types.GroupInfo, error) {
		calls.Add(1)
		<-release
		return &types.GroupInfo{JID: jid}, nil
	}
	var wait sync.WaitGroup
	for range 5 {
		wait.Add(1)
		go func() {
			defer wait.Done()
			if info, err := c.groups.info(context.Background(), jid, fetch); err != nil || info == nil {
				t.Error(err)
			}
		}()
	}
	time.Sleep(20 * time.Millisecond)
	close(release)
	wait.Wait()
	_, _ = c.groups.info(context.Background(), jid, fetch)
	if calls.Load() != 1 {
		t.Fatal("expected one request", calls.Load())
	}
	c.forgetGroups(&events.GroupInfo{JID: jid})
	_, _ = c.groups.info(context.Background(), jid, fetch)
	if calls.Load() != 2 {
		t.Fatal("group_changed must invalidate", calls.Load())
	}
}

func TestJoinedGroupsAreCachedAndFailuresAreNot(t *testing.T) {
	var cache groupCache
	calls := 0
	fail := true
	fetch := func(context.Context) ([]*types.GroupInfo, error) {
		calls++
		if fail {
			return nil, errors.New("offline")
		}
		return []*types.GroupInfo{{}}, nil
	}
	if _, err := cache.joined(context.Background(), fetch); err == nil {
		t.Fatal("expected failure")
	}
	fail = false
	for range 3 {
		if groups, err := cache.joined(context.Background(), fetch); err != nil || len(groups) != 1 {
			t.Fatal(err)
		}
	}
	if calls != 2 {
		t.Fatal(calls)
	}
	cache.invalidate(types.NewJID("1", types.GroupServer))
	_, _ = cache.joined(context.Background(), fetch)
	if calls != 3 {
		t.Fatal("a group change drops the list", calls)
	}
}

func TestGroupQueriesAreRateLimited(t *testing.T) {
	var cache groupCache
	for i := range groupCacheBurst {
		if wait := cache.reserve(); wait != 0 {
			t.Fatal(i, wait)
		}
	}
	if wait := cache.reserve(); wait <= 0 {
		t.Fatal("the fifth request must wait")
	}
}

func TestEditKeepsWhatArrivedWhileSending(t *testing.T) {
	c, f := forwardClient(t), &actionFake{}
	put(t, c, sourceChat, "m", true, time.Minute)
	net := f.net()
	net.send = func(context.Context, types.JID, *waE2E.Message) error {
		row, err := c.chats.GetMessage(sourceChat, "m")
		if err != nil {
			return err
		}
		row.Starred = true
		row.Reactions = []store.Reaction{{Emoji: "👍"}}
		return c.chats.PutMessage(row)
	}
	a := act(sourceChat, "m")
	a.Text = "corregido"
	if _, err := c.action(context.Background(), "edit_message", a, net); err != nil {
		t.Fatal(err)
	}
	row, _ := c.chats.GetMessage(sourceChat, "m")
	if !row.Starred || len(row.Reactions) != 1 || !row.Edited || *row.Text != "corregido" {
		t.Fatalf("%+v", row)
	}
}
