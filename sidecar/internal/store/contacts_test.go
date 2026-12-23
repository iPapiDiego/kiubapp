package store

import (
	"strings"
	"testing"
)

func TestListHidesContactsUntilSearch(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	contactJID := "51912942303@s.whatsapp.net"
	if _, err = s.Update(contactJID, func(c *Chat) { c.Name = "Ana Contacto" }); err != nil {
		t.Fatal(err)
	}
	realJID := "51912942304@s.whatsapp.net"
	if _, err = s.Update(realJID, func(c *Chat) {
		c.Name = "Ana Real"
		c.Last = &Last{Timestamp: 10, ID: "m1"}
	}); err != nil {
		t.Fatal(err)
	}
	msgOnlyJID := "51912942305@s.whatsapp.net"
	if _, err = s.Update(msgOnlyJID, func(c *Chat) { c.Name = "Ana Solo Mensaje" }); err != nil {
		t.Fatal(err)
	}
	if err = s.PutMessage(Message{ID: "x", ChatJID: msgOnlyJID, Timestamp: 5}); err != nil {
		t.Fatal(err)
	}
	groupJID := "123@g.us"
	if _, err = s.Update(groupJID, func(c *Chat) { c.Kind = "group"; c.Name = "Grupo" }); err != nil {
		t.Fatal(err)
	}
	pinnedJID := "51912942306@s.whatsapp.net"
	if _, err = s.Update(pinnedJID, func(c *Chat) { c.Name = "Ana Fijada"; c.Pinned = true }); err != nil {
		t.Fatal(err)
	}

	page, err := s.List(Query{Filter: "all", Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	for _, chat := range page.Chats {
		if chat.JID == contactJID || chat.ContactOnly {
			t.Fatal("contact-only leaked into normal list")
		}
	}
	if len(page.Chats) != 4 {
		t.Fatalf("expected 4 real chats, got %d", len(page.Chats))
	}

	page, err = s.List(Query{Filter: "all", Query: "ANA", Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Chats) != 4 {
		t.Fatalf("expected 3 chats + 1 contact, got %d", len(page.Chats))
	}
	last := page.Chats[len(page.Chats)-1]
	if last.JID != contactJID || !last.ContactOnly || last.Name != "Ana Contacto" {
		t.Fatal("contact should be last and marked contact_only")
	}
	for _, chat := range page.Chats[:len(page.Chats)-1] {
		if chat.ContactOnly {
			t.Fatal("real chats must come before contacts")
		}
	}

	seen := map[string]bool{}
	cursor := (*string)(nil)
	for pageNo := 0; pageNo < 6; pageNo++ {
		part, listErr := s.List(Query{Filter: "all", Query: "ana", Limit: 1, Cursor: cursor})
		if listErr != nil {
			t.Fatal(listErr)
		}
		if len(part.Chats) != 1 {
			t.Fatalf("page %d size", pageNo)
		}
		if seen[part.Chats[0].JID] {
			t.Fatal("duplicate across cursor pages")
		}
		seen[part.Chats[0].JID] = true
		if part.NextCursor == nil {
			break
		}
		cursor = part.NextCursor
	}
	if len(seen) != 4 || !seen[contactJID] {
		t.Fatal("cursor over contacts incomplete")
	}

	for _, filter := range []string{"unread", "favorites", "groups"} {
		part, _ := s.List(Query{Filter: filter, Query: "ana", Limit: 50})
		for _, chat := range part.Chats {
			if chat.ContactOnly || chat.JID == contactJID {
				t.Fatal("contact-only returned with non-all filter")
			}
		}
	}
	archived, _ := s.List(Query{Filter: "all", Archived: true, Query: "ana", Limit: 50})
	if len(archived.Chats) != 0 {
		t.Fatal("contact-only returned as archived")
	}
}

func TestCleanNamesNeverBlank(t *testing.T) {
	if CleanName("  \u200b\t\n ") != "" || CleanName("\u200b\u200b") != "" {
		t.Fatal("invisible name not empty")
	}
	if FirstValidName("  ", "\u200b", "  Ana  ") != "Ana" {
		t.Fatal("first valid candidate")
	}
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	c, err := s.Update("51912942303@s.whatsapp.net", func(c *Chat) {
		c.Name = "  \u200b  "
		c.Last = &Last{Timestamp: 1, ID: "x"}
	})
	if err != nil || c.Name != "+51 912 942 303" {
		t.Fatal("blank direct name must use formatted number")
	}
	g, err := s.Update("123@g.us", func(c *Chat) { c.Kind = "group"; c.Name = "\u200b \u200b" })
	if err != nil || g.Name != "Grupo sin nombre" {
		t.Fatal("blank group name must use fallback")
	}
	if err = s.put(Chat{JID: "51912942304@s.whatsapp.net", Name: strings.Repeat(" ", 3), Kind: "direct", Last: &Last{Timestamp: 2, ID: "y"}}); err != nil {
		t.Fatal(err)
	}
	page, err := s.List(Query{Filter: "all", Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	for _, chat := range page.Chats {
		if CleanName(chat.Name) == "" {
			t.Fatal("list returned blank name")
		}
		if chat.JID == "51912942304@s.whatsapp.net" && chat.Name != "+51 912 942 304" {
			t.Fatal("stored blank name not normalized")
		}
	}
}
