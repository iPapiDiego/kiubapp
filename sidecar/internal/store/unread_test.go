package store

import (
	"testing"
)

func TestUnreadTotalExcludesMutedAndArchived(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chats := []struct {
		jid      string
		unread   int
		muted    bool
		archived bool
	}{
		{"1@s.whatsapp.net", 2, false, false},
		{"2@s.whatsapp.net", 5, true, false},
		{"3@s.whatsapp.net", 4, false, true},
		{"4@lid", 3, false, false},
		{"5@g.us", 1, true, true},
	}
	for _, item := range chats {
		if _, err = s.Update(item.jid, func(c *Chat) {
			c.Unread = item.unread
			c.Muted = item.muted
			c.Archived = item.archived
		}); err != nil {
			t.Fatal(err)
		}
	}
	total, err := s.UnreadTotal()
	if err != nil || total != 5 {
		t.Fatalf("total = %d, err = %v", total, err)
	}
	if _, err = s.Update("1@s.whatsapp.net", func(c *Chat) { c.Unread = 0 }); err != nil {
		t.Fatal(err)
	}
	total, err = s.UnreadTotal()
	if err != nil || total != 3 {
		t.Fatalf("total tras leer = %d, err = %v", total, err)
	}
}
