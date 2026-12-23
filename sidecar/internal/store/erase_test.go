package store

import (
	"bytes"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

const marker = "SECRETO-MARCADOR"

func fillMarked(t *testing.T, s *Store, chat string) {
	t.Helper()
	text := marker + strings.Repeat("x", 200)
	for i := range 300 {
		if err := s.PutMessage(Message{ID: strconv.Itoa(i), ChatJID: chat, Timestamp: int64(i), Kind: "text", Text: &text}); err != nil {
			t.Fatal(err)
		}
	}
}

func assertNoMarker(t *testing.T, dir string) {
	t.Helper()
	files, err := filepath.Glob(filepath.Join(dir, "chats.db*"))
	if err != nil || len(files) == 0 {
		t.Fatal("database missing")
	}
	for _, file := range files {
		b, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		if n := bytes.Count(b, []byte(marker)); n != 0 {
			t.Fatalf("%s keeps %d deleted texts", filepath.Base(file), n)
		}
	}
}

func TestClearLeavesNoDeletedText(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	fillMarked(t, s, "1@s.whatsapp.net")
	if err := s.Clear(); err != nil {
		t.Fatal(err)
	}
	assertNoMarker(t, dir)
}

func TestDeletedChatIsOverwritten(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	fillMarked(t, s, "1@s.whatsapp.net")
	if err := s.Delete("1@s.whatsapp.net"); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	assertNoMarker(t, dir)
}
