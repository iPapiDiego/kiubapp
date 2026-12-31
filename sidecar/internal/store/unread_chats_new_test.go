package store

import "testing"

func TestUnreadTotalCountsChatsNew(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, jid := range []string{"1@s.whatsapp.net", "2@s.whatsapp.net"} {
		if _, err = s.Update(jid, func(c *Chat) { c.Unread = 62 }); err != nil {
			t.Fatal(err)
		}
	}
	if n, err := s.UnreadTotal(); err != nil || n != 2 {
		t.Fatalf("total=%d err=%v", n, err)
	}
}
