package store

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func seedEmptyGroupFixture(t *testing.T, s *Store, groups, direct int) {
	t.Helper()
	tx, err := s.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	insert := func(jid string, c Chat) {
		b, err := json.Marshal(c)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = tx.Exec(`INSERT INTO chats(jid,data) VALUES(?,?)`, jid, b); err != nil {
			t.Fatal(err)
		}
	}
	padded := strings.Repeat("1", 1450)
	for i := 0; i < groups; i++ {
		jid := fmt.Sprintf("%05d%s@g.us", i, padded)
		insert(jid, Chat{
			JID: jid, Kind: "group", Name: strings.Repeat(`"`, 200), Pinned: i%5 == 0,
		})
	}
	for i := 0; i < direct; i++ {
		jid := fmt.Sprintf("%08d@s.whatsapp.net", i)
		insert(jid, Chat{
			JID: jid, Kind: "direct", Name: "normal", Pinned: i%2 == 0,
			Last: &Last{ID: "m", Timestamp: int64(i + 1), Preview: "hola", Kind: "text"},
		})
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
}

// Comprueba que el cursor cruza todas las fronteras (chats normales, grupos
// vacíos fijados y no fijados) sin repetir ni perder chats y siempre termina.
func checkEmptyGroupPagination(t *testing.T, s *Store, groups, direct int, limits []int, budgets []bool) {
	t.Helper()
	total := groups + direct
	for _, limit := range limits {
		for _, budget := range budgets {
			t.Run(fmt.Sprintf("%d-%v", limit, budget), func(t *testing.T) {
				q := Query{Filter: "all", Limit: limit}
				seen := map[string]bool{}
				pages := 0
				cut := false
				for {
					p, e := s.List(q)
					if e != nil {
						t.Fatal(e)
					}
					if budget {
						p, e = LimitChatReply(p, q)
						if e != nil {
							t.Fatal(e)
						}
					}
					pages++
					for _, c := range p.Chats {
						if seen[c.JID] {
							t.Fatal("cursor repeated a chat")
						}
						seen[c.JID] = true
					}
					if p.NextCursor == nil {
						break
					}
					if len(p.Chats) < limit {
						cut = true
					}
					if pages > total+5 {
						t.Fatal("cursor did not terminate")
					}
					q.Cursor = p.NextCursor
				}
				if len(seen) != total {
					t.Fatalf("got %d chats, want %d", len(seen), total)
				}
				if budget && limit == 500 && !cut {
					t.Fatal("fixture did not exercise byte cutoff")
				}
			})
		}
	}
}

func TestEmptyGroupCursorAlwaysAdvances(t *testing.T) {
	t.Run("pequeno", func(t *testing.T) {
		s, err := Open(t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		defer s.Close()
		seedEmptyGroupFixture(t, s, 24, 5)
		// Límites pequeños que cruzan el final de los directos y la página de 24.
		checkEmptyGroupPagination(t, s, 24, 5, []int{1, 6, 24}, []bool{false, true})
		legacy := base64.RawURLEncoding.EncodeToString([]byte(`{"p":false,"t":0,"j":"123@g.us","f":"all","a":false,"q":""}`))
		if _, err = s.List(Query{Filter: "all", Limit: 1, Cursor: &legacy}); err == nil {
			t.Fatal("old cursor must be rejected instead of looping")
		}
	})
	t.Run("grande", func(t *testing.T) {
		s, err := Open(t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		defer s.Close()
		// Un solo caso grande: cruza el presupuesto de bytes con límite 500 y 200.
		seedEmptyGroupFixture(t, s, 600, 5)
		checkEmptyGroupPagination(t, s, 600, 5, []int{200, 500}, []bool{true})
	})
}

func TestChangedChatsStillAdvanceCursor(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for i := 0; i < 8; i++ {
		jid := fmt.Sprintf("%d@g.us", i)
		_, err = s.Update(jid, func(c *Chat) { c.JID = jid; c.Kind = "group"; c.Pinned = i == 0 })
		if err != nil {
			t.Fatal(err)
		}
	}
	q := Query{Filter: "all", Limit: 1}
	var previous *cursor
	for page := 0; page < 20; page++ {
		p, err := s.List(q)
		if err != nil {
			t.Fatal(err)
		}
		if previous != nil && len(p.Chats) > 0 {
			key := Chat{JID: previous.J, Pinned: previous.P, Last: &Last{Timestamp: previous.T}, ContactOnly: previous.C}
			if *previous.E {
				key.Kind = "group"
				key.Last = nil
			}
			if !before(key, p.Chats[0]) {
				t.Fatal("page did not advance")
			}
		}
		if page == 1 {
			_, err = s.Update("7@g.us", func(c *Chat) { c.Pinned = true; c.Name = "changed" })
			if err != nil {
				t.Fatal(err)
			}
		}
		if p.NextCursor == nil {
			return
		}
		b, err := base64.RawURLEncoding.DecodeString(*p.NextCursor)
		if err != nil {
			t.Fatal(err)
		}
		var c cursor
		if err = json.Unmarshal(b, &c); err != nil {
			t.Fatal(err)
		}
		previous = &c
		q.Cursor = p.NextCursor
	}
	t.Fatal("pagination did not terminate")
}
