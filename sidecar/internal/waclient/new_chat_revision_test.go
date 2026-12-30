package waclient

import (
	"context"
	"errors"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types"
)

func TestNewChatCanonicalNumberFromResponse(t *testing.T) {
	query := func(context.Context, []string) ([]types.IsOnWhatsAppResponse, error) {
		return []types.IsOnWhatsAppResponse{{IsIn: true, JID: types.NewJID("5215512345678", types.DefaultUserServer)}}, nil
	}
	result, err := checkNewChatNumber(context.Background(), "+525512345678", "+52 55 1234 5678", "5215512345678", query, func(pn, _ types.JID) types.JID { return pn })
	if err != nil || result.JID != "5215512345678@s.whatsapp.net" || !result.Own || result.Phone == "+52 55 1234 5678" {
		t.Fatalf("canonical number not used: %+v %v", result, err)
	}
}

func TestNewChatRetryFailureIsNotCached(t *testing.T) {
	var cache newChatCache
	calls := 0
	now := time.Now()
	check := func() (newChatResult, error) { calls++; return newChatResult{}, errors.New("offline") }
	cache.lookup("a", "+51999111222", now, check)
	cache.lookup("a", "+51999111222", now, check)
	if calls != 2 {
		t.Fatalf("calls=%d", calls)
	}
}

func TestNewChatCommonLinks(t *testing.T) {
	for _, input := range []string{"https://wa.me/51999111222?text=hola", "https://api.whatsapp.com/send?phone=51999111222&text=hola"} {
		if n, _, ok := normalizeNewChatNumber(input, "51999000111"); !ok || n != "+51999111222" {
			t.Fatalf("link rejected: %s", input)
		}
	}
}

func TestNewChatContactsPrioritizeSavedAndOwn(t *testing.T) {
	own := types.NewJID("51999000111", types.DefaultUserServer)
	saved := types.NewJID("51999000112", types.DefaultUserServer)
	unknown := types.NewJID("51999000113", types.DefaultUserServer)
	hidden := types.NewJID("77", types.HiddenUserServer)
	source := map[types.JID]types.ContactInfo{saved: {FullName: "Ana"}, unknown: {PushName: "Zora"}, hidden: {}}
	contacts := buildNewChatContacts(source, nil, nil, own)
	byID := map[string]newChatContact{}
	for _, c := range contacts {
		byID[c.JID] = c
	}
	if !byID[own.String()].Own || !byID[saved.String()].Saved || byID[unknown.String()].Saved || byID[hidden.String()].Saved {
		t.Fatal("wrong contact categories")
	}
	if byID[saved.String()].Phone == "+51999000112" {
		t.Fatal("number is not internationally formatted")
	}
}

func TestNewChatPhotoDeadline(t *testing.T) {
	started := time.Now()
	photo := newChatPhotoWithin(context.Background(), 20*time.Millisecond, func(ctx context.Context) *string { <-ctx.Done(); return nil })
	if photo != nil || time.Since(started) > time.Second {
		t.Fatal("photo exceeded deadline")
	}
}

func TestNewChatCanonicalLIDUsesStoredPN(t *testing.T) {
	lid := types.NewJID("77", types.HiddenUserServer)
	check := func(context.Context, []string) ([]types.IsOnWhatsAppResponse, error) {
		return []types.IsOnWhatsAppResponse{{IsIn: true, JID: lid}}, nil
	}
	result, err := checkNewChatNumber(context.Background(), "+525512345678", "old", "5215512345678", check, func(pn, _ types.JID) types.JID { return pn }, func(types.JID) (types.JID, error) { return types.NewJID("5215512345678", types.DefaultUserServer), nil })
	if err != nil || result.JID != "5215512345678@s.whatsapp.net" || !result.Own || result.Phone == "old" {
		t.Fatal("did not use mapped number")
	}
}

func TestNewChatLIDFallsBackToTypedOnlyWithoutStoredMapping(t *testing.T) {
	lid := types.NewJID("77", types.HiddenUserServer)
	check := func(context.Context, []string) ([]types.IsOnWhatsAppResponse, error) {
		return []types.IsOnWhatsAppResponse{{IsIn: true, JID: lid, PhoneNumber: types.NewJID("5215512345678", types.DefaultUserServer)}}, nil
	}
	result, err := checkNewChatNumber(context.Background(), "+525512345678", "old", "", check, func(pn, _ types.JID) types.JID { return pn }, func(types.JID) (types.JID, error) { return types.JID{}, nil })
	if err != nil || result.JID != "525512345678@s.whatsapp.net" {
		t.Fatal("did not fall back to the typed number")
	}
}

func TestNewChatFailedRequestsCountForLimit(t *testing.T) {
	var cache newChatCache
	now := time.Now()
	calls := 0
	fail := func() (newChatResult, error) { calls++; return newChatResult{}, errors.New("offline") }
	for i := 0; i < 10; i++ {
		if r := cache.lookup("a", "+51999111222", now, fail); r.Status != "unavailable" {
			t.Fatal(r.Status)
		}
	}
	if r := cache.lookup("a", "+51999111222", now, fail); r.Status != "limited" || calls != 10 {
		t.Fatal("limit ignored failed lookups")
	}
}

func TestNewChatCanonicalRegionalVariants(t *testing.T) {
	cases := []struct{ input, canonical string }{
		{"+551112345678", "5511912345678"},
		{"+541112345678", "5491112345678"},
		{"+525512345678", "5215512345678"},
	}
	for _, tc := range cases {
		check := func(context.Context, []string) ([]types.IsOnWhatsAppResponse, error) {
			return []types.IsOnWhatsAppResponse{{IsIn: true, JID: types.NewJID(tc.canonical, types.DefaultUserServer)}}, nil
		}
		got, err := checkNewChatNumber(context.Background(), tc.input, "typed", tc.canonical, check, func(pn, _ types.JID) types.JID { return pn })
		if err != nil || got.JID != tc.canonical+"@s.whatsapp.net" || !got.Own || got.Phone == "typed" {
			t.Fatal("canonical identity not used")
		}
	}
}

func TestNewChatLinkKeepsExplicitPlus(t *testing.T) {
	for _, input := range []string{"https://api.whatsapp.com/send?phone=+51999111222&text=hola", "https://wa.me/+51999111222"} {
		if n, _, ok := normalizeNewChatNumber(input, "14155550100"); !ok || n != "+51999111222" {
			t.Fatal("lost explicit prefix")
		}
	}
}

func TestNewChatLIDLookupFailureDoesNotOpenTypedNumber(t *testing.T) {
	lid := types.NewJID("77", types.HiddenUserServer)
	check := func(context.Context, []string) ([]types.IsOnWhatsAppResponse, error) {
		return []types.IsOnWhatsAppResponse{{IsIn: true, JID: lid}}, nil
	}
	_, err := checkNewChatNumber(context.Background(), "+525512345678", "old", "", check, func(pn, _ types.JID) types.JID { return pn }, func(types.JID) (types.JID, error) { return types.JID{}, errors.New("database") })
	if err == nil {
		t.Fatal("mapping failure must not open the typed number")
	}
}
