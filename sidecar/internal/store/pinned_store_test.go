package store

import (
	"database/sql"
	"encoding/json"
	"path/filepath"
	"testing"
	"time"
)

func TestVersionedMigrationAndPinnedStore(t *testing.T) {
	dir := t.TempDir()
	legacyPath := filepath.Join(dir, "chats.db")
	raw, err := sql.Open("sqlite", legacyPath)
	if err != nil {
		t.Fatal(err)
	}
	legacyChat, _ := json.Marshal(Chat{JID: "1@s.whatsapp.net", Name: "Ana", Kind: "direct", Last: &Last{Preview: "hola", Timestamp: 1, ID: "m1"}})
	legacyMsg, _ := json.Marshal(Message{ID: "m1", ChatJID: "1@s.whatsapp.net", Kind: "text", Timestamp: 1})
	for _, statement := range []string{
		`CREATE TABLE chats(jid TEXT PRIMARY KEY, data BLOB NOT NULL)`,
		`CREATE TABLE last_message(jid TEXT PRIMARY KEY REFERENCES chats(jid) ON DELETE CASCADE, id TEXT NOT NULL)`,
		`CREATE TABLE messages(chat_jid TEXT NOT NULL,id TEXT NOT NULL, timestamp INTEGER NOT NULL, client_id TEXT, data BLOB NOT NULL, PRIMARY KEY(chat_jid,id))`,
	} {
		if _, err = raw.Exec(statement); err != nil {
			t.Fatal(err)
		}
	}
	for _, insert := range []struct {
		query string
		args  []any
	}{
		{`INSERT INTO chats(jid,data) VALUES(?,?)`, []any{"1@s.whatsapp.net", legacyChat}},
		{`INSERT INTO last_message(jid,id) VALUES(?,?)`, []any{"1@s.whatsapp.net", "m1"}},
		{`INSERT INTO messages(chat_jid,id,timestamp,client_id,data) VALUES(?,?,?,?,?)`, []any{"1@s.whatsapp.net", "m1", 1, "", legacyMsg}},
	} {
		if _, err = raw.Exec(insert.query, insert.args...); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = raw.Exec(`PRAGMA user_version=4`); err != nil {
		t.Fatal(err)
	}
	if err = raw.Close(); err != nil {
		t.Fatal(err)
	}
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	var version int
	if err = s.db.QueryRow(`PRAGMA user_version`).Scan(&version); err != nil || version != 5 {
		t.Fatalf("schema version = %d, %v", version, err)
	}
	chat, err := s.Get("1@s.whatsapp.net")
	if err != nil || chat.Name != "Ana" || chat.Last == nil || chat.Last.Preview != "hola" || chat.Last.Kind != "text" {
		t.Fatalf("legacy data lost: %+v last=%+v, %v", chat, chat.Last, err)
	}
	now := time.Unix(1000, 0)
	if pinned, changed, err := s.SetPinned("2@s.whatsapp.net", "missing", 0, now); err != nil || pinned != nil || changed {
		t.Fatalf("missing message pinned: %+v, %v, %v", pinned, changed, err)
	}
	text := "mensaje fijado"
	if err = s.PutMessage(Message{ID: "p1", ChatJID: "2@s.whatsapp.net", Kind: "text", Text: &text, Timestamp: 2}); err != nil {
		t.Fatal(err)
	}
	if err = s.PutMessage(Message{ID: "p2", ChatJID: "2@s.whatsapp.net", Kind: "text", Timestamp: 3}); err != nil {
		t.Fatal(err)
	}
	pinned, changed, err := s.SetPinned("2@s.whatsapp.net", "p1", 0, now)
	if err != nil || pinned == nil || !changed || pinned.ID != "p1" || pinned.Preview != "mensaje fijado" {
		t.Fatalf("pin = %+v, %v, %v", pinned, changed, err)
	}
	page, err := s.ListMessages("2@s.whatsapp.net", 1, nil)
	if err != nil || page.Pinned == nil || page.Pinned.ID != "p1" || page.NextBefore == nil {
		t.Fatalf("recent page pinned = %+v, %v", page.Pinned, err)
	}
	older, err := s.ListMessages("2@s.whatsapp.net", 1, page.NextBefore)
	if err != nil || older.Pinned != nil {
		t.Fatalf("older page pinned = %+v, %v", older.Pinned, err)
	}
	if err = s.PutMessage(Message{ID: "p1", ChatJID: "2@s.whatsapp.net", Kind: "deleted", Timestamp: 2}); err != nil {
		t.Fatal(err)
	}
	if got, err := s.Pinned("2@s.whatsapp.net", now); err != nil || got != nil {
		t.Fatalf("deleted message stayed pinned: %+v, %v", got, err)
	}
	if err = s.PutMessage(Message{ID: "p2", ChatJID: "2@s.whatsapp.net", Kind: "text", Timestamp: 3}); err != nil {
		t.Fatal(err)
	}
	expires := now.Add(time.Hour).Unix()
	if _, changed, err = s.SetPinned("2@s.whatsapp.net", "p2", expires, now); err != nil || !changed {
		t.Fatalf("timed pin = %v, %v", changed, err)
	}
	if got, _ := s.Pinned("2@s.whatsapp.net", now); got == nil || got.ID != "p2" {
		t.Fatal("timed pin missing before expiry")
	}
	if got, _ := s.Pinned("2@s.whatsapp.net", now.Add(2*time.Hour)); got != nil {
		t.Fatal("timed pin survived expiry")
	}
	if removed, err := s.Unpin("2@s.whatsapp.net", "p2"); err != nil || !removed {
		t.Fatalf("unpin = %v, %v", removed, err)
	}
	if _, changed, err = s.SetPinned("2@s.whatsapp.net", "p2", 0, now); err != nil || !changed {
		t.Fatal("repin failed")
	}
	if err = s.Clear(); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Pinned("2@s.whatsapp.net", now); got != nil {
		t.Fatal("pin survived clear")
	}
}
