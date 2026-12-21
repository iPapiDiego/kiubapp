package store

import "testing"

func TestIsRealChatForChannelsBroadcastsAndGroups(t *testing.T) {
	if IsRealChat(Chat{Kind: "channel"}) || IsRealChat(Chat{Kind: "broadcast"}) {
		t.Fatal("empty channels and broadcasts must not be real chats")
	}
	if !IsRealChat(Chat{Kind: "channel", Last: &Last{}}) || !IsRealChat(Chat{Kind: "broadcast", Last: &Last{}}) {
		t.Fatal("channels and broadcasts with last message must be real chats")
	}
	if !IsRealChat(Chat{Kind: "group"}) {
		t.Fatal("groups without messages must remain real chats")
	}
}

func TestListHidesEmptyChannelsUntilSearchByName(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	emptyChannel := "123@newsletter"
	if _, err = s.Update(emptyChannel, func(c *Chat) { c.Name = "Novedades" }); err != nil {
		t.Fatal(err)
	}
	emptyBroadcast := "456@broadcast"
	if _, err = s.Update(emptyBroadcast, func(c *Chat) { c.Name = "Avisos Difusión" }); err != nil {
		t.Fatal(err)
	}
	activeChannel := "789@newsletter"
	if _, err = s.Update(activeChannel, func(c *Chat) {
		c.Name = "Canal activo"
		c.Last = &Last{Preview: "hola", Timestamp: 10, ID: "m1"}
	}); err != nil {
		t.Fatal(err)
	}
	messageChannel := "999@newsletter"
	if _, err = s.Update(messageChannel, func(c *Chat) { c.Name = "Canal con historial" }); err != nil {
		t.Fatal(err)
	}
	if err = s.PutMessage(Message{ID: "h1", ChatJID: messageChannel, Timestamp: 5}); err != nil {
		t.Fatal(err)
	}
	groupJID := "123@g.us"
	if _, err = s.Update(groupJID, func(c *Chat) { c.Kind = "group"; c.Name = "Grupo vacío" }); err != nil {
		t.Fatal(err)
	}

	page, err := s.List(Query{Filter: "all", Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, chat := range page.Chats {
		if chat.ContactOnly {
			t.Fatalf("normal list leaked contact_only chat: %+v", chat)
		}
		seen[chat.JID] = true
	}
	if seen[emptyChannel] || seen[emptyBroadcast] {
		t.Fatalf("empty channels/broadcasts leaked into chats list: %+v", page.Chats)
	}
	if !seen[activeChannel] || !seen[messageChannel] || !seen[groupJID] {
		t.Fatalf("expected active channel, channel with messages and group: %+v", page.Chats)
	}

	for _, tc := range []struct{ query, jid string }{
		{"novedades", emptyChannel},
		{"difusion", emptyBroadcast},
	} {
		found, listErr := s.List(Query{Filter: "all", Query: tc.query, Limit: 50})
		if listErr != nil {
			t.Fatal(listErr)
		}
		matches := 0
		for _, chat := range found.Chats {
			if chat.JID != tc.jid {
				continue
			}
			matches++
			if chat.ContactOnly {
				t.Fatalf("channel search result %s must not be contact_only", tc.jid)
			}
		}
		if matches != 1 {
			t.Fatalf("search %q returned %d matches for %s", tc.query, matches, tc.jid)
		}
	}

	archived, err := s.List(Query{Filter: "all", Archived: true, Query: "novedades", Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	if len(archived.Chats) != 0 {
		t.Fatalf("empty channel must not appear as archived search result: %+v", archived.Chats)
	}
}
