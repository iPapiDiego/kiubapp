package store

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func TestChatReplyBudgetAndCursor(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	q := Query{Filter: "all", Limit: 500}
	// Include quotes and control characters because JSON escaping expands them.
	for i := 0; i < 500; i++ {
		jid := fmt.Sprintf("%08d@s.whatsapp.net", i)
		_, err = s.Update(jid, func(c *Chat) {
			c.JID = jid
			c.Name = strings.Repeat("\"", 200)
			c.Kind = "direct"
			c.Last = &Last{Timestamp: int64(500 - i), Preview: strings.Repeat("\x01", 2000)}
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	seen := map[string]bool{}
	pages := 0
	for {
		p, err := s.List(q)
		if err != nil {
			t.Fatal(err)
		}
		// Sender names can be resolved after List; test the final form.
		for i := range p.Chats {
			p.Chats[i].Last.SenderName = strings.Repeat("\"", 2000)
		}
		p, err = LimitChatReply(p, q)
		if err != nil {
			t.Fatal(err)
		}
		pages++
		b, err := json.Marshal(struct {
			V    int    `json:"v"`
			ID   string `json:"id"`
			OK   bool   `json:"ok"`
			Data Page   `json:"data"`
		}{1, strings.Repeat("a", 36), true, p})
		if err != nil || len(b) >= 1<<20 {
			t.Fatalf("line budget exceeded: %d, %v", len(b), err)
		}
		for _, c := range p.Chats {
			if seen[c.JID] {
				t.Fatal("duplicate chat")
			}
			seen[c.JID] = true
		}
		if p.NextCursor == nil {
			break
		}
		q.Cursor = p.NextCursor
	}
	if len(seen) != 500 {
		t.Fatalf("lost chats: %d", len(seen))
	}
	if pages < 2 {
		t.Fatal("fixture did not exercise byte pagination")
	}
}
