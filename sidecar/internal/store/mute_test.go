package store

import (
	"testing"
	"time"
)

// Filas guardadas antes de muted_until: no hay migración, solo un campo JSON opcional.
func TestMuteFromPreviousSchemaAndExpiry(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	insert := func(jid, data string) {
		if _, err := s.db.Exec("INSERT INTO chats(jid,data) VALUES(?,?)", jid, []byte(data)); err != nil {
			t.Fatal(err)
		}
	}
	insert("1@s.whatsapp.net", `{"jid":"1@s.whatsapp.net","name":"Antiguo","kind":"direct","unread":1,"muted":true,"pinned":true}`)
	insert("2@s.whatsapp.net", `{"jid":"2@s.whatsapp.net","name":"Vencido","kind":"direct","unread":2,"muted":true,"muted_until":1,"pinned":true}`)
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	if s, err = Open(dir); err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if total, err := s.UnreadTotal(); err != nil || total != 2 {
		t.Fatalf("unread = %d %v", total, err)
	}
	page, err := s.List(Query{Filter: "all", Limit: 10})
	if err != nil || len(page.Chats) != 2 {
		t.Fatalf("list = %d %v", len(page.Chats), err)
	}
	for _, chat := range page.Chats {
		if chat.Muted != (chat.JID == "1@s.whatsapp.net") {
			t.Fatal("muted state", chat.JID)
		}
	}
	if chat, err := s.Get("2@s.whatsapp.net"); err != nil || chat.Muted || chat.MutedUntil != 0 {
		t.Fatal("expired chat still muted", err)
	}
	now := time.Now()
	if ids, err := s.ExpiredMutes(now); err != nil || len(ids) != 1 {
		t.Fatal("expired", ids, err)
	}
	until := now.Add(time.Hour).Unix()
	if _, err := s.Update("1@s.whatsapp.net", func(c *Chat) { c.SetMute(true, until) }); err != nil {
		t.Fatal(err)
	}
	if next, err := s.NextMuteExpiry(now); err != nil || next != until {
		t.Fatal("next", next, err)
	}
}

func TestSetMuteNormalizes(t *testing.T) {
	var c Chat
	c.SetMute(true, 1<<62)
	if !c.Muted || c.MutedUntil != 0 {
		t.Fatal("forever")
	}
	c.SetMute(true, 1)
	if c.Muted || c.MutedUntil != 0 {
		t.Fatal("past end")
	}
}
