package store

import (
	"encoding/json"
	"strings"
	"testing"
	"unicode/utf8"
)

const lineLimit = 1 << 20

func oversized(id string) Message {
	huge := strings.Repeat("ñ", 600000)
	return Message{ID: id, ChatJID: "1@s.whatsapp.net", SenderName: huge, Timestamp: 10, Kind: "document",
		Media:     &Media{MIME: huge, FileName: huge + ".pdf"},
		Quoted:    &Quoted{ID: huge, SenderName: huge, Preview: huge},
		Reactions: []Reaction{{Emoji: huge, Count: 1}, {Emoji: "👍", Count: 1}}}
}

func assertBounded(t *testing.T, s *Store, chat string) {
	t.Helper()
	page, err := s.ListMessages(chat, 100, nil)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(page)
	if len(page.Messages) != 1 || len(b) >= lineLimit {
		t.Fatalf("messages=%d bytes=%d", len(page.Messages), len(b))
	}
	m := page.Messages[0]
	if name := m.Media.FileName; utf8.RuneCountInString(name) != MaxFileNameRunes || !strings.HasSuffix(name, ".pdf") {
		t.Fatalf("file name: %d runes", utf8.RuneCountInString(name))
	}
	if len(m.Reactions) != 1 || m.Reactions[0].Emoji != "👍" {
		t.Fatalf("reactions=%d", len(m.Reactions))
	}
}

func TestOversizedFieldsAreClippedOnWrite(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.PutMessage(oversized("A")); err != nil {
		t.Fatal(err)
	}
	assertBounded(t, s, "1@s.whatsapp.net")
}

func TestOversizedStoredRowsAreClippedOnRead(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	m := oversized("A")
	raw, _ := json.Marshal(m)
	if _, err := s.db.Exec("INSERT INTO messages(chat_jid,id,timestamp,data) VALUES(?,?,?,?)", m.ChatJID, m.ID, m.Timestamp, raw); err != nil {
		t.Fatal(err)
	}
	assertBounded(t, s, m.ChatJID)
}

func TestOversizedReactionIsRejected(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.PutMessage(Message{ID: "A", ChatJID: "1@s.whatsapp.net", Timestamp: 1, Kind: "text"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.React("1@s.whatsapp.net", "A", "2@s.whatsapp.net", strings.Repeat("x", MaxEmojiBytes+1), false); err == nil {
		t.Fatal("oversized reaction accepted")
	}
}

func TestLongNamesAreClipped(t *testing.T) {
	if got := utf8.RuneCountInString(CleanName(strings.Repeat("é", 5000))); got != MaxNameRunes {
		t.Fatalf("name runes=%d", got)
	}
}
