package waclient

import (
	"context"
	"errors"
	"go.mau.fi/whatsmeow/types"
	"testing"
	"time"
)

func TestNewChatLookupLimitAndCache(t *testing.T) {
	var gate newChatCache
	now := time.Unix(1000, 0)
	calls := 0
	query := func() (newChatResult, error) {
		calls++
		return newChatResult{Status: "found", JID: "1@s.whatsapp.net"}, nil
	}
	for i := 0; i < 2; i++ {
		result := gate.lookup("account", "+51999111222", now, query)
		if result.Status != "found" {
			t.Fatal(result.Status)
		}
	}
	if calls != 1 {
		t.Fatalf("calls: %d", calls)
	}
	for i := 0; i < 9; i++ {
		gate.lookup("account", string(rune('a'+i)), now, query)
	}
	if got := gate.lookup("account", "another", now, query); got.Status != "limited" {
		t.Fatal(got.Status)
	}
	if got := gate.lookup("account", "another", now.Add(time.Minute), func() (newChatResult, error) { return newChatResult{}, errors.New("network") }); got.Status != "unavailable" {
		t.Fatal(got.Status)
	}
}

func TestNewChatNormalize(t *testing.T) {
	for _, input := range []string{"999 111 222", "+51 999-111-222", "https://wa.me/51999111222", "wa.me/51999111222", "0051 (999) 111 222"} {
		number, _, ok := normalizeNewChatNumber(input, "51999000111")
		if !ok || number != "+51999111222" {
			t.Fatalf("could not normalize %q", input)
		}
	}
	if _, _, ok := normalizeNewChatNumber("123", "51999000111"); ok {
		t.Fatal("incomplete accepted")
	}
}

func TestNewChatFailureIsRetriedAndDoesNotTurnIntoNotFound(t *testing.T) {
	var cache newChatCache
	count := 0
	query := func() (newChatResult, error) { count++; return newChatResult{}, errors.New("offline") }
	now := time.Unix(1000, 0)
	for i := 0; i < 2; i++ {
		if result := cache.lookup("account", "+51999111222", now, query); result.Status != "unavailable" {
			t.Fatal(result.Status)
		}
	}
	if count != 2 {
		t.Fatal("failure was cached")
	}
	cache.lookup("account", "+51999111222", now.Add(31*time.Second), query)
	if count != 3 {
		t.Fatal("failure was cached")
	}
}

func TestNewChatCheckUsesOneNumberAndDistinguishesFailure(t *testing.T) {
	var received []string
	check := func(_ context.Context, phones []string) ([]types.IsOnWhatsAppResponse, error) {
		received = append(received, phones...)
		return []types.IsOnWhatsAppResponse{{IsIn: true, JID: types.NewJID("42", types.HiddenUserServer)}}, nil
	}
	out, err := checkNewChatNumber(context.Background(), "+51999111222", "+51 999 111 222", "51999000111", check, func(jid, _ types.JID) types.JID { return jid })
	if err != nil || out.Status != "found" || out.JID != "51999111222@s.whatsapp.net" || len(received) != 1 || received[0] != "+51999111222" {
		t.Fatal("invalid lookup result")
	}
	_, err = checkNewChatNumber(context.Background(), "+51999111222", "+51 999 111 222", "51999000111", func(context.Context, []string) ([]types.IsOnWhatsAppResponse, error) {
		return nil, errors.New("offline")
	}, func(j, _ types.JID) types.JID { return j })
	if err == nil {
		t.Fatal("failure must not mean not found")
	}
	missing, err := checkNewChatNumber(context.Background(), "+51999111222", "+51 999 111 222", "51999000111", func(context.Context, []string) ([]types.IsOnWhatsAppResponse, error) {
		return []types.IsOnWhatsAppResponse{{IsIn: false}}, nil
	}, func(j, _ types.JID) types.JID { return j })
	if err != nil || missing.Status != "not_found" {
		t.Fatal("unregistered number not reported")
	}
}

func TestNewChatExistingLIDIsReused(t *testing.T) {
	pn := types.NewJID("51999111222", types.DefaultUserServer)
	lid := types.NewJID("12345678", types.HiddenUserServer)
	exists := func(j types.JID) bool { return j == lid }
	if got := chooseNewChatIdentity(pn, lid, exists); got != lid {
		t.Fatal("did not reuse existing LID")
	}
	if got := chooseNewChatIdentity(pn, lid, func(types.JID) bool { return false }); got != pn {
		t.Fatal("new chat did not use canonical number")
	}
}
