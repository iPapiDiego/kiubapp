package store

import (
	"context"
	"testing"
)

func TestOldUnreadRepairOnce(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.repairOldUnread(context.Background()); err != nil {
		t.Fatal(err)
	}
	for _, v := range []struct {
		jid    string
		unread int
	}{{"1@s.whatsapp.net", 62}, {"2@s.whatsapp.net", 1}} {
		if _, err = s.Update(v.jid, func(c *Chat) { c.Unread = v.unread }); err != nil {
			t.Fatal(err)
		}
		for _, m := range []Message{{ID: "old", Timestamp: 10, Kind: "text"}, {ID: "own", Timestamp: 20, FromMe: true, Kind: "text"}, {ID: "new", Timestamp: 30, Kind: "text"}} {
			m.ChatJID = v.jid
			if err = s.PutMessage(m); err != nil {
				t.Fatal(err)
			}
		}
	}
	if _, err = s.db.Exec(`DELETE FROM app_metadata WHERE key='unread_repair_v1'`); err != nil {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.Close() }()
	c, err := s.Get("1@s.whatsapp.net")
	if err != nil || c.Unread != 1 {
		t.Fatalf("primera lectura=%d err=%v", c.Unread, err)
	}
	c, err = s.Get("2@s.whatsapp.net")
	if err != nil || c.Unread != 1 {
		t.Fatalf("manual=%d err=%v", c.Unread, err)
	}
	if _, err = s.Update("1@s.whatsapp.net", func(c *Chat) { c.Unread = 8 }); err != nil {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	c, err = s.Get("1@s.whatsapp.net")
	if err != nil || c.Unread != 8 {
		t.Fatalf("segunda apertura=%d err=%v", c.Unread, err)
	}
}

func TestUnreadRepairCancellationAndRollback(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	jid := "99@s.whatsapp.net"
	if _, err = s.Update(jid, func(c *Chat) { c.Unread = 8 }); err != nil {
		t.Fatal(err)
	}
	for _, m := range []Message{{ID: "old", Timestamp: 1, Kind: "text"}, {ID: "own", Timestamp: 2, FromMe: true, Kind: "text"}} {
		m.ChatJID = jid
		if err = s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = s.db.Exec(`DELETE FROM app_metadata WHERE key='unread_repair_v1'`); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err = s.repairOldUnread(ctx); err == nil {
		t.Fatal("no se detectó cancelación")
	}
	if _, err = s.db.Exec(`CREATE TRIGGER fail_repair_marker BEFORE INSERT ON app_metadata WHEN NEW.key='unread_repair_v1' BEGIN SELECT RAISE(ABORT,'test'); END`); err != nil {
		t.Fatal(err)
	}
	if err = s.repairOldUnread(context.Background()); err == nil {
		t.Fatal("no se detectó fallo del marcador")
	}
	var marked int
	if err = s.db.QueryRow(`SELECT COUNT(*) FROM app_metadata WHERE key='unread_repair_v1'`).Scan(&marked); err != nil || marked != 0 {
		t.Fatalf("marca=%d err=%v", marked, err)
	}
	c, err := s.Get(jid)
	if err != nil || c.Unread != 8 {
		t.Fatalf("cambio parcial=%d err=%v", c.Unread, err)
	}
}
func TestUnreadRepairIgnoresNoEarlierIncoming(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	jid := "100@s.whatsapp.net"
	if _, err = s.Update(jid, func(c *Chat) { c.Unread = 7 }); err != nil {
		t.Fatal(err)
	}
	if err = s.PutMessage(Message{ID: "own", ChatJID: jid, FromMe: true, Timestamp: 20, Kind: "text"}); err != nil {
		t.Fatal(err)
	}
	if err = s.PutMessage(Message{ID: "later", ChatJID: jid, Timestamp: 30, Kind: "text"}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec(`DELETE FROM app_metadata WHERE key='unread_repair_v1'`); err != nil {
		t.Fatal(err)
	}
	if err = s.repairOldUnread(context.Background()); err != nil {
		t.Fatal(err)
	}
	c, err := s.Get(jid)
	if err != nil || c.Unread != 7 {
		t.Fatalf("unread=%d err=%v", c.Unread, err)
	}
}
