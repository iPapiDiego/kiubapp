package store

import (
	"go.mau.fi/whatsmeow/types"
	"os"
	"path/filepath"
	"strings"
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

func TestFallbackNames(t *testing.T) {
	for _, tc := range []struct{ jid, want string }{{"51912942303@s.whatsapp.net", "+51 912 942 303"}, {"123@g.us", "Grupo sin nombre"}, {"123@lid", "Contacto sin nombre"}} {
		jid, err := types.ParseJID(tc.jid)
		if err != nil {
			t.Fatal(err)
		}
		if got := FallbackName(jid); got != tc.want {
			t.Fatal("fallback mismatch")
		}
	}
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	c, err := s.Update("123@g.us", func(c *Chat) { c.Name = c.JID })
	if err != nil || c.Name != "Grupo sin nombre" {
		t.Fatal("raw identifier was not replaced")
	}
}
func TestCursorWithLongAccentedQuery(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	query := strings.Repeat("é", 100)
	for _, id := range []string{"1@s.whatsapp.net", "2@s.whatsapp.net"} {
		_, err = s.Update(id, func(c *Chat) { c.Name = query })
		if err != nil {
			t.Fatal(err)
		}
	}
	q := Query{Filter: "all", Query: query, Limit: 1}
	p, err := s.List(q)
	if err != nil || p.NextCursor == nil || len(*p.NextCursor) > 2048 || len(*p.NextCursor) <= 256 {
		t.Fatal("cursor length")
	}
	q.Cursor = p.NextCursor
	p, err = s.List(q)
	if err != nil || len(p.Chats) != 1 {
		t.Fatal("cursor round trip")
	}
}
