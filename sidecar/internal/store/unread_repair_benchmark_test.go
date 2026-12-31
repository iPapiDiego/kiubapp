package store

import (
	"context"
	"fmt"
	"testing"
)

func BenchmarkUnreadRepair100k(b *testing.B) {
	s, err := Open(b.TempDir())
	if err != nil {
		b.Fatal(err)
	}
	defer s.Close()
	if err = s.repairOldUnread(context.Background()); err != nil {
		b.Fatal(err)
	}
	tx, err := s.db.Begin()
	if err != nil {
		b.Fatal(err)
	}
	chat, err := tx.Prepare(`INSERT INTO chats(jid,data) VALUES(?,?)`)
	if err != nil {
		b.Fatal(err)
	}
	msg, err := tx.Prepare(`INSERT INTO messages(chat_jid,id,timestamp,data) VALUES(?,?,?,?)`)
	if err != nil {
		b.Fatal(err)
	}
	for i := 0; i < 1000; i++ {
		jid := fmt.Sprintf("%d@s.whatsapp.net", i)
		if _, err = chat.Exec(jid, `{"unread":62}`); err != nil {
			b.Fatal(err)
		}
		for j := 0; j < 100; j++ {
			data := `{"from_me":false,"kind":"text"}`
			if j == 90 {
				data = `{"from_me":true,"kind":"text"}`
			}
			if _, err = msg.Exec(jid, fmt.Sprint(j), j, data); err != nil {
				b.Fatal(err)
			}
		}
	}
	chat.Close()
	msg.Close()
	if _, err = tx.Exec(`DELETE FROM app_metadata WHERE key='unread_repair_v1'`); err != nil {
		b.Fatal(err)
	}
	if err = tx.Commit(); err != nil {
		b.Fatal(err)
	}
	b.ResetTimer()
	if err = s.repairOldUnread(context.Background()); err != nil {
		b.Fatal(err)
	}
	b.StopTimer()
}

func BenchmarkUnreadAfterOwnNoOwn100k(b *testing.B) {
	s, err := Open(b.TempDir())
	if err != nil {
		b.Fatal(err)
	}
	defer s.Close()
	tx, err := s.db.Begin()
	if err != nil {
		b.Fatal(err)
	}
	stmt, err := tx.Prepare(`INSERT INTO messages(chat_jid,id,timestamp,data) VALUES(?,?,?,?)`)
	if err != nil {
		b.Fatal(err)
	}
	for i := 0; i < 100000; i++ {
		if _, err = stmt.Exec("123@g.us", fmt.Sprint(i), i, `{"from_me":false,"kind":"text"}`); err != nil {
			b.Fatal(err)
		}
	}
	if err = stmt.Close(); err != nil {
		b.Fatal(err)
	}
	if err = tx.Commit(); err != nil {
		b.Fatal(err)
	}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		_, found, err := s.UnreadAfterOwnMessage("123@g.us")
		if err != nil || found {
			b.Fatalf("found=%v err=%v", found, err)
		}
	}
}
