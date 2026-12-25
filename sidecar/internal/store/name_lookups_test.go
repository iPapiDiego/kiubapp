package store

import (
	"testing"
	"time"
)

func TestNameLookupsExpireAfterSevenDaysAndClear(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	now := time.Unix(1_800_000_000, 0)
	if err := s.MarkNameLookups([]string{"1@s.whatsapp.net"}, now); err != nil {
		t.Fatal(err)
	}
	if err := s.MarkNameLookups([]string{"2@s.whatsapp.net"}, now.Add(24*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if got := s.NameLookups(now.Add(6 * 24 * time.Hour)); !got["1@s.whatsapp.net"] || !got["2@s.whatsapp.net"] {
		t.Fatalf("recent lookups = %v", got)
	}
	if got := s.NameLookups(now.Add(7 * 24 * time.Hour)); got["1@s.whatsapp.net"] || !got["2@s.whatsapp.net"] {
		t.Fatalf("expired lookups = %v", got)
	}
	if err := s.Clear(); err != nil {
		t.Fatal(err)
	}
	if got := s.NameLookups(now); len(got) != 0 {
		t.Fatalf("after clear = %v", got)
	}
}
