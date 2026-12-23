package store

import (
	"testing"
	"time"
)

func TestStatusExpiryAndSeen(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	now := time.Now()
	old := StatusItem{ID: "old", Kind: "text", Timestamp: now.Add(-25 * time.Hour).Unix()}
	active := StatusItem{ID: "active", Kind: "image", Timestamp: now.Add(-time.Hour).Unix(), Media: &Media{MIME: "image/jpeg", Size: 10}}
	if err = s.PutStatus("123@lid", "fixture", old, nil, now); err != nil {
		t.Fatal(err)
	}
	if err = s.PutStatus("123@lid", "fixture", active, []byte{1}, now); err != nil {
		t.Fatal(err)
	}
	g, err := s.Statuses(now)
	if err != nil || len(g) != 1 || len(g[0].Items) != 1 || g[0].Items[0].Viewed {
		t.Fatal("status window")
	}
	if err = s.MarkStatusSeen("123@lid", "active"); err != nil {
		t.Fatal(err)
	}
	if err = s.PutStatus("123@lid", "fixture", active, nil, now); err != nil {
		t.Fatal(err)
	}
	item, source, err := s.Status("123@lid", "active")
	if err != nil || !item.Viewed || item.Media == nil || len(source) != 1 {
		t.Fatal("status viewed or source")
	}
	g, err = s.Statuses(now.Add(25 * time.Hour))
	if err != nil || len(g) != 0 {
		t.Fatal("expired status")
	}
}

func TestCallsPageByLastID(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for i, id := range []string{"a", "b", "c"} {
		if err = s.PutCall(Call{ID: id, Timestamp: int64(i), Direction: "in", Kind: "voice"}); err != nil {
			t.Fatal(err)
		}
	}
	page, err := s.Calls(nil, 2)
	if err != nil || len(page) != 2 || page[0].ID != "c" {
		t.Fatal("call page")
	}
	before := page[1].ID
	page, err = s.Calls(&before, 2)
	if err != nil || len(page) != 1 || page[0].ID != "a" {
		t.Fatal("call pagination")
	}
}

func TestMergeStatusWithoutChat(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	now := time.Now()
	item := StatusItem{ID: "a", Kind: "text", Timestamp: now.Unix()}
	if err = s.PutStatus("123@lid", "fixture", item, nil, now); err != nil {
		t.Fatal(err)
	}
	if err = s.PutCall(Call{ID: "c", ChatJID: "123@lid", Timestamp: now.Unix()}); err != nil {
		t.Fatal(err)
	}
	moved, err := s.MergeF5("123@lid", "123@s.whatsapp.net")
	if err != nil || !moved {
		t.Fatal("missing migration")
	}
	if _, _, err = s.Status("123@s.whatsapp.net", "a"); err != nil {
		t.Fatal("status lost")
	}
	call, err := s.GetCall("c")
	if err != nil || call.ChatJID != "123@s.whatsapp.net" {
		t.Fatal("call migration")
	}
}
