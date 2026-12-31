package store

import (
	"testing"
	"time"
)

func TestEarlyReadLifecycle(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	lid, pn := "999@lid", "111@s.whatsapp.net"
	if err = s.RememberEarlyReads(lid, []string{"before"}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.MergeChat(lid, pn); err != nil {
		t.Fatal(err)
	}
	if err = s.PutMessage(Message{ChatJID: pn, ID: "before", Timestamp: 100, Kind: "text"}); err != nil {
		t.Fatal(err)
	}
	if err = s.ResolveEarlyReads(pn); err != nil {
		t.Fatal(err)
	}
	var pending int
	if err = s.db.QueryRow(`SELECT COUNT(*) FROM early_reads`).Scan(&pending); err != nil || pending != 0 {
		t.Fatalf("pendientes=%d err=%v", pending, err)
	}
	cursor, ok := s.DiagnosticReadCursor(pn)
	if !ok || cursor != 100 {
		t.Fatalf("marca=%d existe=%v", cursor, ok)
	}
	if err = s.RememberEarlyReads(pn, []string{"clear"}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Update(pn, func(*Chat) {}); err != nil {
		t.Fatal(err)
	}
	if _, _, err = s.ClearChat(pn, time.Now().Unix()); err != nil {
		t.Fatal(err)
	}
	if err = s.db.QueryRow(`SELECT COUNT(*) FROM early_reads`).Scan(&pending); err != nil || pending != 0 {
		t.Fatalf("tras vaciar=%d err=%v", pending, err)
	}
}
func TestEarlyReadExpiry(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	jid := "111@s.whatsapp.net"
	if _, err = s.db.Exec(`INSERT INTO early_reads(chat_jid,id,received_at) VALUES(?,?,?)`, jid, "old", time.Now().Add(-31*24*time.Hour).Unix()); err != nil {
		t.Fatal(err)
	}
	if err = s.PutMessage(Message{ChatJID: jid, ID: "old", Timestamp: 100, Kind: "text"}); err != nil {
		t.Fatal(err)
	}
	if err = s.ResolveEarlyReads(jid); err != nil {
		t.Fatal(err)
	}
	if _, ok := s.DiagnosticReadCursor(jid); ok {
		t.Fatal("el recibo caducado avanzó la marca")
	}
}

func TestAliasOlderCursorKeepsManualUnread(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	lid, pn := "888@lid", "222@s.whatsapp.net"
	if _, err = s.Update(pn, func(c *Chat) { c.Unread = 1 }); err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec(`INSERT INTO read_cursors(chat_jid,timestamp,message_id) VALUES(?,?,?),(?,?,?)`, lid, 10, "old", pn, 20, "new"); err != nil {
		t.Fatal(err)
	}
	if _, err = s.MergeChat(lid, pn); err != nil {
		t.Fatal(err)
	}
	c, err := s.Get(pn)
	if err != nil || c.Unread != 1 {
		t.Fatalf("manual=%d err=%v", c.Unread, err)
	}
}
