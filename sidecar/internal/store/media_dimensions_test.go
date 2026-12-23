package store

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestMediaDimensionsValidation(t *testing.T) {
	cases := []struct {
		w, h uint32
		ok   bool
	}{
		{1, 1, true},
		{20000, 20000, true},
		{0, 100, false},
		{100, 0, false},
		{20001, 100, false},
		{100, 20001, false},
	}
	for _, tc := range cases {
		w, h := MediaDimensions(tc.w, tc.h)
		if tc.ok && (w != tc.w || h != tc.h) {
			t.Fatalf("valid dims %d×%d rejected", tc.w, tc.h)
		}
		if !tc.ok && (w != 0 || h != 0) {
			t.Fatalf("invalid dims %d×%d kept", tc.w, tc.h)
		}
	}
}

func TestMediaWidthHeightPersistWithoutMigration(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat := "1@s.whatsapp.net"
	if err := s.PutMessage(Message{ID: "m1", ChatJID: chat, Timestamp: 1, Kind: "image", Media: &Media{
		MIME: "image/jpeg", HasThumb: true, Width: 1280, Height: 720,
	}}); err != nil {
		t.Fatal(err)
	}
	got, err := s.GetMessage(chat, "m1")
	if err != nil || got.Media == nil || got.Media.Width != 1280 || got.Media.Height != 720 {
		t.Fatalf("stored dimensions lost: %+v, %v", got.Media, err)
	}
	zero, err := json.Marshal(Message{ID: "old", ChatJID: chat, Kind: "image", Media: &Media{MIME: "image/jpeg"}})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(zero), `"width"`) || strings.Contains(string(zero), `"height"`) {
		t.Fatalf("zero dimensions must be omitted: %s", zero)
	}
}
