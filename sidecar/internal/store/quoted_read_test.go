package store

import "testing"

func TestPageResolvesStoredEmptyQuotesWithoutRewriting(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat := "123@s.whatsapp.net"
	for _, m := range []Message{
		{ID: "original", ChatJID: chat, Timestamp: 1, Kind: "image", Media: &Media{HasThumb: true}},
		{ID: "reply", ChatJID: chat, Timestamp: 2, Kind: "text", Quoted: &Quoted{ID: "original"}},
		{ID: "missing", ChatJID: chat, Timestamp: 3, Kind: "text", Quoted: &Quoted{ID: "absent"}},
	} {
		if err := s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	page, err := s.ListMessages(chat, 10, nil)
	if err != nil {
		t.Fatal(err)
	}
	q := page.Messages[1].Quoted
	if q == nil || q.Kind != "image" || q.Preview == "" || q.HasThumb == nil || !*q.HasThumb || q.Available == nil || !*q.Available {
		t.Fatalf("resolved: %+v", q)
	}
	q = page.Messages[2].Quoted
	if q == nil || q.Available == nil || *q.Available || q.Preview != "Mensaje no disponible" {
		t.Fatalf("missing: %+v", q)
	}
	stored, err := s.GetMessage(chat, "reply")
	if err != nil || stored.Quoted.Preview != "" {
		t.Fatalf("database changed: %+v, %v", stored.Quoted, err)
	}
}
