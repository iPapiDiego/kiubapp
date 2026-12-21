package store

import (
	"os"
	"path/filepath"
	"testing"
)

func TestList(t *testing.T) {
	d := t.TempDir()
	s, e := Open(d)
	if e != nil {
		t.Fatal(e)
	}
	defer s.Close()
	i, e := os.Stat(filepath.Join(d, "chats.db"))
	if e != nil || i.Mode().Perm() != 0600 {
		t.Fatal("database permissions")
	}
	for _, c := range []Chat{{JID: "a", Name: "Álvaro", Kind: "direct", Last: &Last{Timestamp: 1, ID: "1"}, Pinned: true}, {JID: "b", Name: "Beta", Kind: "group", Last: &Last{Timestamp: 3, ID: "2"}, Unread: 2, Favorite: true}, {JID: "c", Name: "Café", Kind: "direct", Last: &Last{Timestamp: 2, ID: "3"}}, {JID: "d", Name: "Delta", Archived: true}} {
		_, e = s.Update(c.JID, func(v *Chat) { *v = c })
		if e != nil {
			t.Fatal(e)
		}
	}
	q := Query{Filter: "all", Limit: 2}
	p, e := s.List(q)
	if e != nil || len(p.Chats) != 2 || p.Chats[0].JID != "a" || p.Chats[1].JID != "b" || p.NextCursor == nil {
		t.Fatal("ordering or cursor")
	}
	q.Cursor = p.NextCursor
	p, e = s.List(q)
	if e != nil || len(p.Chats) != 1 || p.Chats[0].JID != "c" || p.NextCursor != nil {
		t.Fatal("next page")
	}
	q.Cursor = nil
	q.Query = "ALVARO"
	p, e = s.List(q)
	if e != nil || len(p.Chats) != 1 || p.Chats[0].JID != "a" {
		t.Fatal("folded search")
	}
	q.Query = ""
	q.Filter = "unread"
	p, _ = s.List(q)
	if len(p.Chats) != 1 || p.Chats[0].JID != "b" {
		t.Fatal("unread")
	}
	q.Filter = "groups"
	p, _ = s.List(q)
	if len(p.Chats) != 1 || p.Chats[0].JID != "b" {
		t.Fatal("groups")
	}
	q.Filter = "favorites"
	p, _ = s.List(q)
	if len(p.Chats) != 1 || p.Chats[0].JID != "b" {
		t.Fatal("favorites")
	}
	q.Filter = "all"
	q.Archived = true
	p, _ = s.List(q)
	if len(p.Chats) != 1 || p.Chats[0].JID != "d" {
		t.Fatal("archive")
	}
	_, e = s.Update("a", func(v *Chat) { v.Name = "Nuevo" })
	if e != nil {
		t.Fatal(e)
	}
	c, e := s.Get("a")
	if e != nil || c.Name != "Nuevo" || c.Last.ID != "1" {
		t.Fatal("upsert")
	}
}
