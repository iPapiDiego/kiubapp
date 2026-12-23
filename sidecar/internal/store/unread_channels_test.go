package store

import "testing"

func TestUnreadTotalExcludesChannelsButCountsCommunities(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	seeds := []struct {
		jid string
		fn  func(*Chat)
	}{
		{"1@newsletter", func(c *Chat) { c.Unread = 5 }},
		{"10@g.us", func(c *Chat) { c.Unread = 2; c.IsCommunity = true }},
		{"11@g.us", func(c *Chat) { c.Unread = 4; c.CommunityJID = "10@g.us" }},
		{"1@s.whatsapp.net", func(c *Chat) { c.Unread = 3 }},
		{"2@s.whatsapp.net", func(c *Chat) { c.Unread = 7; c.Muted = true }},
		{"12@g.us", func(c *Chat) { c.Unread = 9; c.Archived = true }},
	}
	for _, item := range seeds {
		if _, err = s.Update(item.jid, item.fn); err != nil {
			t.Fatal(err)
		}
	}
	total, err := s.UnreadTotal()
	if err != nil || total != 9 {
		t.Fatalf("total = %d, err = %v (canal excluido, comunidades y directos incluidos)", total, err)
	}
}
