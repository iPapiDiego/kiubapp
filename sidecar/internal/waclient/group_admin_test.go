package waclient

import (
	"context"
	"errors"
	"testing"

	"go.mau.fi/whatsmeow/types"
)

func TestGroupAdminVerifierCachesAndInvalidates(t *testing.T) {
	group := types.NewJID("group", types.GroupServer)
	admin := types.NewJID("admin", types.DefaultUserServer)
	other := types.NewJID("other", types.DefaultUserServer)
	calls := 0
	verifier := newGroupAdminVerifier(func(context.Context, types.JID) (*types.GroupInfo, error) {
		calls++
		return &types.GroupInfo{Participants: []types.GroupParticipant{{JID: admin, IsAdmin: true}, {JID: other}}}, nil
	})
	if !verifier.check(context.Background(), group, []types.JID{admin}) {
		t.Fatal("admin rejected")
	}
	if verifier.check(context.Background(), group, []types.JID{other}) {
		t.Fatal("member accepted")
	}
	if calls != 1 {
		t.Fatalf("expected one request, got %d", calls)
	}
	verifier.invalidate(group)
	if !verifier.check(context.Background(), group, []types.JID{admin}) || calls != 2 {
		t.Fatal("stale membership survived invalidation")
	}
}
func TestGroupAdminVerifierFailsClosed(t *testing.T) {
	verifier := newGroupAdminVerifier(func(context.Context, types.JID) (*types.GroupInfo, error) { return nil, errors.New("unavailable") })
	if verifier.check(context.Background(), types.NewJID("g", types.GroupServer), []types.JID{types.NewJID("a", types.DefaultUserServer)}) {
		t.Fatal("verification failure accepted")
	}
}
