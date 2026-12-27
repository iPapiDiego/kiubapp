package waclient

import (
	"errors"
	"fmt"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"testing"
)

func TestAvatarAbsenceIsDistinctFromNetworkErrors(t *testing.T) {
	for _, err := range []error{whatsmeow.ErrProfilePictureNotSet, fmt.Errorf("wrapped: %w", whatsmeow.ErrProfilePictureUnauthorized)} {
		if !avatarAbsent(err) {
			t.Fatal("confirmed absence not recognized")
		}
	}
	if avatarAbsent(errors.New("offline")) || avatarAbsent(nil) {
		t.Fatal("network failure treated as absence")
	}
}

func TestPictureEventRequestsAvatarInvalidation(t *testing.T) {
	seen := make(chan string, 1)
	c := clientWithFake(t, &fakeConnection{}, func(event string, data any) {
		if event == "avatar_invalidate" {
			seen <- data.(map[string]any)["jid"].(string)
		}
	})
	c.onConnectionEvent(1, &events.Picture{JID: types.NewJID("12345678", types.DefaultUserServer)})
	select {
	case jid := <-seen:
		if jid != "12345678@s.whatsapp.net" {
			t.Fatal("wrong invalidation JID")
		}
	default:
		t.Fatal("missing avatar invalidation")
	}
}

func TestPictureEventInvalidatesPhoneAndLID(t *testing.T) {
	seen := map[string]bool{}
	c := clientWithFake(t, &fakeConnection{}, func(event string, data any) {
		if event == "avatar_invalidate" {
			seen[data.(map[string]any)["jid"].(string)] = true
		}
	})
	phone, lid := types.NewJID("12345678", types.DefaultUserServer), types.NewJID("900001", types.HiddenUserServer)
	c.syncer.ResolveLID = func(j types.JID) types.JID {
		if j == phone {
			return lid
		}
		return types.EmptyJID
	}
	c.syncer.ResolvePN = func(j types.JID) types.JID {
		if j == lid {
			return phone
		}
		return types.EmptyJID
	}
	c.onConnectionEvent(1, &events.Picture{JID: phone})
	if !seen[phone.String()] || !seen[lid.String()] {
		t.Fatal("picture aliases were not both invalidated")
	}
}
