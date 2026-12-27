package waclient

import (
	"context"
	"go.mau.fi/whatsmeow/types"
	"testing"
)

func TestGroupCacheClearAllowsRefill(t *testing.T) {
	var cache groupCache
	jid := types.NewJID("123", types.GroupServer)
	calls := 0
	fetch := func(context.Context, types.JID) (*types.GroupInfo, error) { calls++; return &types.GroupInfo{}, nil }
	if _, err := cache.info(context.Background(), jid, fetch); err != nil {
		t.Fatal(err)
	}
	cache.clear()
	cache.clear()
	if _, err := cache.info(context.Background(), jid, fetch); err != nil {
		t.Fatal(err)
	}
	if calls != 2 {
		t.Fatalf("cache not cleared: %d", calls)
	}
}
