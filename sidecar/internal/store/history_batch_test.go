package store

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestHistoryBatchPreservesLocalStateAndDedupes(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat := "1@s.whatsapp.net"
	read := "read"
	edited := "texto editado"
	local := Message{ID: "m1", ChatJID: chat, Timestamp: 100, Kind: "text", Text: &edited, Edited: true, FromMe: true, Status: &read, Starred: true, Reactions: []Reaction{{Emoji: "👍", Count: 1, FromMe: true}}}
	if err = s.PutMessage(local); err != nil {
		t.Fatal(err)
	}
	old := "viejo"
	deleted := "borrado"
	if err = s.PutMessage(Message{ID: "m2", ChatJID: chat, Timestamp: 50, Kind: "deleted", Text: &deleted}); err != nil {
		t.Fatal(err)
	}
	origin := "1@lid"
	items := []HistoryItem{
		{Message: Message{ID: "m1", ChatJID: chat, Timestamp: 100, Kind: "text", Text: &old, Status: &read, OriginalChatJID: origin}},
		{Message: Message{ID: "m2", ChatJID: chat, Timestamp: 50, Kind: "text", Text: &old}},
		{Message: Message{ID: "m3", ChatJID: chat, Timestamp: 150, Kind: "text", Text: &old, OriginalChatJID: origin}},
	}
	for i := 0; i < 2; i++ {
		if _, err = s.PutHistoryBatch(items); err != nil {
			t.Fatal(err)
		}
	}
	m1, err := s.GetMessage(chat, "m1")
	if err != nil || m1.Text == nil || *m1.Text != edited || !m1.Edited || !m1.Starred || m1.Status == nil || *m1.Status != "read" || len(m1.Reactions) != 1 {
		t.Fatalf("local edit/read/star/reactions overwritten: %+v, %v", m1, err)
	}
	m2, err := s.GetMessage(chat, "m2")
	if err != nil || m2.Kind != "deleted" {
		t.Fatalf("local deletion overwritten: %+v, %v", m2, err)
	}
	m3, err := s.GetMessage(chat, "m3")
	if err != nil || m3.OriginalChatJID != origin || m3.ServerID != 0 {
		t.Fatalf("original chat not stored: %+v, %v", m3, err)
	}
	raw, err := json.Marshal(m3)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "original_chat_jid") || strings.Contains(string(raw), "@lid") {
		t.Fatalf("original chat exposed to interface: %s", raw)
	}
	page, err := s.ListMessages(chat, 100, nil)
	if err != nil || len(page.Messages) != 3 {
		t.Fatalf("repeated block duplicated messages: %d, %v", len(page.Messages), err)
	}
	for i := 1; i < len(page.Messages); i++ {
		if page.Messages[i-1].Timestamp > page.Messages[i].Timestamp {
			t.Fatal("messages not ordered")
		}
	}
}

func TestLegacyDatabaseWithoutNewFieldsOpens(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	legacy := `{"id":"old","chat_jid":"1@s.whatsapp.net","sender_jid":"1@s.whatsapp.net","sender_name":"A","from_me":false,"timestamp":10,"kind":"text","text":"hola","caption":null,"media":null,"quoted":null,"reactions":[],"status":null,"edited":false,"starred":false}`
	if _, err = s.db.Exec(`INSERT INTO messages(chat_jid,id,timestamp,data) VALUES(?,?,?,?)`, "1@s.whatsapp.net", "old", 10, []byte(legacy)); err != nil {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	m, err := s.GetMessage("1@s.whatsapp.net", "old")
	if err != nil || m.Text == nil || *m.Text != "hola" || m.OriginalChatJID != "" || m.ServerID != 0 {
		t.Fatalf("legacy message failed: %+v, %v", m, err)
	}
}
