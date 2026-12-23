package store

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

const chatR = "1@g.us"

// seedReactions guarda un mensaje y n emojis distintos de otros autores.
func seedReactions(t *testing.T, s *Store, text string, n int, emoji func(int) string) {
	t.Helper()
	if err := s.PutMessage(Message{ID: "A", ChatJID: chatR, Timestamp: 1, Kind: "text", Text: &text}); err != nil {
		t.Fatal(err)
	}
	for i := range n {
		if _, err := s.db.Exec("INSERT INTO reactions(chat_jid,message_id,actor,emoji,from_me) VALUES(?,?,?,?,0)", chatR, "A", fmt.Sprint(i), emoji(i)); err != nil {
			t.Fatal(err)
		}
	}
}

func openedPage(t *testing.T, s *Store) (Message, int) {
	t.Helper()
	page, err := s.ListMessages(chatR, 100, nil)
	if err != nil || len(page.Messages) != 1 {
		t.Fatalf("messages=%d err=%v", len(page.Messages), err)
	}
	b, err := json.Marshal(page)
	if err != nil {
		t.Fatal(err)
	}
	return page.Messages[0], len(b)
}

func hasOwn(list []Reaction) bool {
	for _, r := range list {
		if r.FromMe {
			return true
		}
	}
	return false
}

func TestReactionLimitKeepsOwnAndPageOpens(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	seedReactions(t, s, "hola", 2100, func(i int) string { return fmt.Sprintf("e%05d", i) })
	// La propia ordena la última: sin protegerla se perdería al llegar al tope.
	result, err := s.React(chatR, "A", "me", "z", true)
	if err != nil {
		t.Fatal(err)
	}
	m, size := openedPage(t, s)
	for _, list := range [][]Reaction{result, m.Reactions} {
		if len(list) != 2000 || !hasOwn(list) {
			t.Fatalf("reactions=%d own=%v", len(list), hasOwn(list))
		}
	}
	if size >= lineLimit {
		t.Fatalf("page bytes=%d", size)
	}
}

func TestOversizedReplyIsTrimmedWithoutTouchingStorage(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	// "<" ocupa seis bytes en JSON: el peor caso de texto y reacciones.
	wide := strings.Repeat("<", MaxEmojiBytes-5)
	seedReactions(t, s, strings.Repeat("<", MaxTextRunes), 1999, func(i int) string { return fmt.Sprintf("%s%05d", wide, i) })
	if _, err := s.React(chatR, "A", "me", "z", true); err != nil {
		t.Fatal(err)
	}
	m, size := openedPage(t, s)
	if size >= lineLimit || !hasOwn(m.Reactions) {
		t.Fatalf("page bytes=%d own=%v", size, hasOwn(m.Reactions))
	}
	stored, err := s.GetMessage(chatR, "A")
	if err != nil || len(stored.Reactions) != 2000 {
		t.Fatalf("stored=%d err=%v", len(stored.Reactions), err)
	}
}
