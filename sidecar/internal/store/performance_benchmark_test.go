package store

import (
	"encoding/json"
	"fmt"
	"os"
	"testing"
	"time"
)

// TestSyntheticHistoryLatency is opt-in because it writes 50,000 synthetic messages.
func TestSyntheticHistoryLatency(t *testing.T) {
	if os.Getenv("WA_SYNTH_BENCH") != "1" {
		t.Skip("set WA_SYNTH_BENCH=1")
	}
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	tx, err := s.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 1500; i++ {
		suffix := "s.whatsapp.net"
		if i < 800 {
			suffix = "lid"
		}
		jid := fmt.Sprintf("%d@%s", 100000+i, suffix)
		c := Chat{JID: jid, Name: fmt.Sprintf("Synthetic %d", i), Kind: "direct"}
		if i < 30 {
			c.Last = &Last{Timestamp: int64(i + 1), Preview: "synthetic"}
			c.Archived = i%5 == 0
		}
		b, _ := json.Marshal(c)
		if _, err = tx.Exec("INSERT INTO chats(jid,data) VALUES(?,?)", jid, b); err != nil {
			t.Fatal(err)
		}
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		for i := 0; i < 50000; i++ {
			jid := fmt.Sprintf("%d@lid", 100000+i%30)
			m := Message{ID: fmt.Sprintf("m%06d", i), ChatJID: jid, Timestamp: int64(i + 1), Kind: "text"}
			if e := s.PutMessage(m); e != nil {
				done <- e
				return
			}
		}
		done <- nil
	}()
	var maxChat, maxMessage time.Duration
	count := 0
	started := time.Now()
	for {
		select {
		case err := <-done:
			if err != nil {
				t.Fatal(err)
			}
			t.Logf("synthetic messages=50000 reads=%d elapsed=%s chats_max=%s messages_max=%s", count, time.Since(started), maxChat, maxMessage)
			return
		default:
		}
		start := time.Now()
		if _, err = s.List(Query{Filter: "all", Limit: 50}); err != nil {
			t.Fatal(err)
		}
		if d := time.Since(start); d > maxChat {
			maxChat = d
		}
		start = time.Now()
		if _, err = s.ListMessages("100000@lid", 50, nil); err != nil {
			t.Fatal(err)
		}
		if d := time.Since(start); d > maxMessage {
			maxMessage = d
		}
		count++
	}
}
