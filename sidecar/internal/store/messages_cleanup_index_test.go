package store

import (
	"fmt"
	"strings"
	"testing"
)

func TestPutMessageCleansOnlyReplacedMessageOrphans(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat := "1@s.whatsapp.net"
	other := "2@s.whatsapp.net"
	cleanup := func() {
		t.Helper()
		for _, q := range []string{
			"DELETE FROM media_sources", "DELETE FROM reactions", "DELETE FROM pinned_messages", "DELETE FROM messages",
		} {
			if _, err := s.db.Exec(q); err != nil {
				t.Fatal(err)
			}
		}
	}
	seedOrphanRows := func(chatJID, id string) {
		t.Helper()
		if _, err := s.db.Exec(`INSERT INTO media_sources(chat_jid,id,descriptor) VALUES(?,?,?)`, chatJID, id, []byte("media")); err != nil {
			t.Fatal(err)
		}
		if _, err := s.db.Exec(`INSERT INTO reactions(chat_jid,message_id,actor,emoji,from_me) VALUES(?,?,?,?,?)`, chatJID, id, "actor", "👍", 0); err != nil {
			t.Fatal(err)
		}
	}
	exists := func(table, chatJID, id string) bool {
		var n int
		column := "id"
		if table == "reactions" {
			column = "message_id"
		}
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM `+table+` WHERE chat_jid=? AND `+column+`=?`, chatJID, id).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n > 0
	}
	if err = s.PutMessage(Message{ID: "keep", ChatJID: chat, Timestamp: 1, Kind: "text"}); err != nil {
		t.Fatal(err)
	}
	seedOrphanRows(chat, "keep")
	seedOrphanRows(chat, "unrelated-orphan")
	if err = s.PutMessage(Message{ID: "normal", ChatJID: chat, Timestamp: 2, Kind: "text"}); err != nil {
		t.Fatal(err)
	}
	if !exists("media_sources", chat, "unrelated-orphan") || !exists("reactions", chat, "unrelated-orphan") {
		t.Fatal("normal PutMessage cleaned unrelated orphans")
	}
	if err = s.PutMessage(Message{ID: "replaced", ChatJID: chat, ClientID: "client-1", Timestamp: 3, Kind: "text"}); err != nil {
		t.Fatal(err)
	}
	seedOrphanRows(chat, "replaced")
	if err = s.PutMessage(Message{ID: "replacement", ChatJID: chat, ClientID: "client-1", Timestamp: 4, Kind: "text"}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.GetMessage(chat, "replaced"); err == nil {
		t.Fatal("replaced echo still stored")
	}
	if exists("media_sources", chat, "replaced") || exists("reactions", chat, "replaced") {
		t.Fatal("replaced echo orphan rows were not cleaned")
	}
	if !exists("media_sources", chat, "keep") || !exists("reactions", chat, "keep") {
		t.Fatal("cleanup touched another message")
	}
	if !exists("media_sources", chat, "unrelated-orphan") || !exists("reactions", chat, "unrelated-orphan") {
		t.Fatal("cleanup touched unrelated orphan rows")
	}
	if err = s.PutMessage(Message{ID: "cross-chat", ChatJID: other, ClientID: "client-1", Timestamp: 5, Kind: "text"}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.GetMessage(other, "cross-chat"); err != nil {
		t.Fatalf("cross-chat replacement missing: %v", err)
	}
	cleanup()
}

func TestMessageGalleryIndexMigrationKeepsData(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	text := "legacy"
	if _, err = s.db.Exec(`INSERT INTO messages(chat_jid,id,timestamp,data) VALUES(?,?,?,?)`,
		"1@s.whatsapp.net", "0000", 1, []byte(`{"id":"0000","chat_jid":"1@s.whatsapp.net","kind":"text","text":"legacy"}`)); err != nil {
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
	rows, err := s.readDB.Query(`PRAGMA index_list(messages)`)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for rows.Next() {
		var seq, unique, partial int
		var name, origin string
		if err = rows.Scan(&seq, &name, &unique, &origin, &partial); err != nil {
			rows.Close()
			t.Fatal(err)
		}
		if name == "message_gallery" {
			found = true
		}
	}
	rows.Close()
	if !found {
		t.Fatal("message_gallery index not created on open")
	}
	var plan string
	planRows, err := s.readDB.Query(`EXPLAIN QUERY PLAN SELECT data FROM messages WHERE (timestamp<? OR (timestamp=? AND id<?) OR (timestamp=? AND id=? AND chat_jid<?)) ORDER BY timestamp DESC,id DESC,chat_jid DESC`, 10, 10, "m", 10, "m", "z")
	if err != nil {
		t.Fatal(err)
	}
	for planRows.Next() {
		var id, parent, notused int
		var detail string
		if err = planRows.Scan(&id, &parent, &notused, &detail); err != nil {
			planRows.Close()
			t.Fatal(err)
		}
		plan += detail + "\n"
	}
	planRows.Close()
	if strings.Contains(strings.ToUpper(plan), "TEMP B-TREE") || !strings.Contains(plan, "message_gallery") {
		t.Fatalf("gallery does not use the timestamp index:\n%s", plan)
	}
	stored, err := s.GetMessage("1@s.whatsapp.net", "0000")
	if err != nil || stored.Text == nil || *stored.Text != text {
		t.Fatalf("legacy message changed or removed after migration: %+v, %v", stored, err)
	}
}

func TestNoTwoThousandMessageTruncation(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat := "1@s.whatsapp.net"
	items := make([]HistoryItem, 0, 2100)
	for i := 0; i < 2100; i++ {
		text := "historial"
		items = append(items, HistoryItem{Message: Message{
			ID: fmt.Sprintf("h%04d", i), ChatJID: chat, Timestamp: int64(i + 1), Kind: "text", Text: &text,
		}})
	}
	if _, err = s.PutHistoryBatch(items); err != nil {
		t.Fatal(err)
	}
	var count int
	if err = s.db.QueryRow(`SELECT COUNT(*) FROM messages WHERE chat_jid=?`, chat).Scan(&count); err != nil || count != 2100 {
		t.Fatalf("history batch retained %d messages, err=%v", count, err)
	}
	if _, err = s.GetMessage(chat, "h0000"); err != nil {
		t.Fatal("history batch truncated the oldest message")
	}
	lid := "123@lid"
	pn := "123@s.whatsapp.net"
	for _, jid := range []string{lid, pn} {
		if _, err = s.Update(jid, func(c *Chat) { c.Name = jid }); err != nil {
			t.Fatal(err)
		}
	}
	merged := make([]HistoryItem, 0, 2005)
	for i := 0; i < 2005; i++ {
		text := "lid"
		merged = append(merged, HistoryItem{Message: Message{
			ID: fmt.Sprintf("m%04d", i), ChatJID: lid, Timestamp: int64(i + 1), Kind: "text", Text: &text,
		}})
	}
	if _, err = s.PutHistoryBatch(merged); err != nil {
		t.Fatal(err)
	}
	if _, err = s.MergeChat(lid, pn); err != nil {
		t.Fatal(err)
	}
	if err = s.db.QueryRow(`SELECT COUNT(*) FROM messages WHERE chat_jid=?`, pn).Scan(&count); err != nil || count != 2005 {
		t.Fatalf("merge retained %d messages, err=%v", count, err)
	}
}
