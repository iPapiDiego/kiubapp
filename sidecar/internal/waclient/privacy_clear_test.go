package waclient

import (
	"context"
	"go.mau.fi/whatsmeow/types"
	"testing"
)

func TestClearGroupCacheDoesNotBlockNewRequests(t *testing.T) {
	var cache groupCache
	jid := types.NewJID("123", types.GroupServer)
	started, release := make(chan struct{}), make(chan struct{})
	done := make(chan struct{})
	go func() {
		_, _ = cache.info(context.Background(), jid, func(context.Context, types.JID) (*types.GroupInfo, error) {
			close(started)
			<-release
			return &types.GroupInfo{}, nil
		})
		close(done)
	}()
	<-started
	cache.clear()
	close(release)
	<-done
	calls := 0
	if _, err := cache.info(context.Background(), jid, func(context.Context, types.JID) (*types.GroupInfo, error) { calls++; return &types.GroupInfo{}, nil }); err != nil || calls != 1 {
		t.Fatalf("cache refilled across clear or became blocked: %d %v", calls, err)
	}
}
