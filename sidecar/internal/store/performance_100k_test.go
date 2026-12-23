package store

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"testing"
	"time"
)

// TestHundredThousandMessageChatPerformance mide las operaciones de un chat con
// 100.000 mensajes sintéticos; se ejecuta solo con WA_PERF_100K=1.
func TestHundredThousandMessageChatPerformance(t *testing.T) {
	if os.Getenv("WA_PERF_100K") != "1" {
		t.Skip("set WA_PERF_100K=1")
	}
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	const total = 100000
	const mainChat = "1000000@s.whatsapp.net"
	insertChats := func() {
		tx, err := s.db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		insert := func(jid string, ts int64, unread int) {
			c := Chat{
				JID: jid, Name: jid, Kind: "direct",
				Last: &Last{ID: "last", Timestamp: ts, Preview: "hola", Kind: "text"}, Unread: unread,
			}
			b, err := json.Marshal(c)
			if err != nil {
				t.Fatal(err)
			}
			if _, err = tx.Exec(`INSERT INTO chats(jid,data) VALUES(?,?)`, jid, b); err != nil {
				t.Fatal(err)
			}
		}
		insert(mainChat, int64(total+500), 1)
		for i := 0; i < 999; i++ {
			insert(fmt.Sprintf("%d@s.whatsapp.net", 200000+i), int64(900000-i), i%7)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
	}
	insertChats()
	batch := make([]HistoryItem, 0, 500)
	flush := func() {
		if len(batch) == 0 {
			return
		}
		if _, err := s.PutHistoryBatch(batch); err != nil {
			t.Fatal(err)
		}
		batch = batch[:0]
	}
	for i := 0; i < total; i++ {
		text := fmt.Sprintf("mensaje sintetico de prueba %06d", i)
		if i == 5 {
			text = "mensaje con aguja"
		}
		batch = append(batch, HistoryItem{Message: Message{
			ID: fmt.Sprintf("m%06d", i), ChatJID: mainChat, Timestamp: int64(i + 1), Kind: "text", Text: &text,
		}})
		if len(batch) == cap(batch) {
			flush()
		}
	}
	flush()

	measure := func(name string, run func()) time.Duration {
		t.Helper()
		times := make([]time.Duration, 3)
		for i := range times {
			start := time.Now()
			run()
			times[i] = time.Since(start)
		}
		sort.Slice(times, func(i, j int) bool { return times[i] < times[j] })
		t.Logf("%s median=%s max=%s", name, times[1].Round(time.Microsecond), times[2].Round(time.Microsecond))
		return times[1]
	}
	save := measure("save", func() {
		text := "mensaje nuevo"
		m := Message{ID: fmt.Sprintf("new-%d", time.Now().UnixNano()), ChatJID: mainChat, Timestamp: int64(total + 1000), Kind: "text", Text: &text}
		if err := s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
	})
	first := measure("first_page", func() {
		page, err := s.ListMessages(mainChat, 50, nil)
		if err != nil || len(page.Messages) != 50 {
			t.Fatalf("first page: %d, %v", len(page.Messages), err)
		}
	})
	oldCursorBytes, err := json.Marshal(messageCursor{Chat: mainChat, Timestamp: 1001, ID: "m001000"})
	if err != nil {
		t.Fatal(err)
	}
	oldCursor := base64.RawURLEncoding.EncodeToString(oldCursorBytes)
	old := measure("old_page", func() {
		page, err := s.ListMessages(mainChat, 50, &oldCursor)
		if err != nil || len(page.Messages) != 50 || page.Messages[len(page.Messages)-1].ID != "m000999" {
			t.Fatalf("old page: %d, %v", len(page.Messages), err)
		}
	})
	search := measure("search", func() {
		page, err := s.SearchMessages(mainChat, "aguja", 50, nil)
		if err != nil || len(page.Results) != 1 || page.Results[0].ID != "m000005" {
			t.Fatalf("search: %+v, %v", page, err)
		}
	})
	counters := measure("counters", func() {
		if _, err := s.UnreadTotal(); err != nil {
			t.Fatal(err)
		}
	})
	chats := measure("chat_list", func() {
		page, err := s.List(Query{Filter: "all", Limit: 50})
		if err != nil || len(page.Chats) != 50 {
			t.Fatalf("chat list: %d, %v", len(page.Chats), err)
		}
	})
	t.Logf("100k chat: save=%s first=%s old=%s search=%s counters=%s chats=%s",
		save.Round(time.Microsecond), first.Round(time.Microsecond), old.Round(time.Microsecond),
		search.Round(time.Microsecond), counters.Round(time.Microsecond), chats.Round(time.Microsecond))
	for name, d := range map[string]time.Duration{
		"save": save, "first": first, "old": old, "counters": counters, "chats": chats,
	} {
		if d >= 50*time.Millisecond {
			t.Fatalf("%s exceeded 50ms: %s", name, d)
		}
	}
	if search >= 300*time.Millisecond {
		t.Fatalf("search exceeded 300ms: %s", search)
	}
}
