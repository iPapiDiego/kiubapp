package store

import (
	"testing"
	"time"
)

func TestHistoryMetaAndPendingSurviveReopen(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	linked := time.Unix(1000, 0)
	if err = s.MarkHistoryLinked(linked); err != nil {
		t.Fatal(err)
	}
	if err = s.MarkHistoryBlock(time.Unix(2000, 0), 40); err != nil {
		t.Fatal(err)
	}
	if err = s.AddHistoryIdle(10 * time.Minute); err != nil {
		t.Fatal(err)
	}
	if err = s.PutPendingHistory("n1", []byte("blob")); err != nil {
		t.Fatal(err)
	}
	// Una segunda entrega de la misma notificación no la duplica.
	if err = s.PutPendingHistory("n1", []byte("blob")); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err = Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	m := s.HistoryMeta()
	if m.LinkedAt != 1000 || m.LastBlockAt != 2000 || m.Percent != 40 || m.Idle != 10*time.Minute {
		t.Fatalf("meta = %+v", m)
	}
	list, err := s.PendingHistory()
	if err != nil || len(list) != 1 || list[0].ID != "n1" || string(list[0].Data) != "blob" || list[0].Attempts != 0 {
		t.Fatalf("pending = %+v %v", list, err)
	}
	if err = s.RetryPendingHistory("n1"); err != nil {
		t.Fatal(err)
	}
	if list, _ = s.PendingHistory(); list[0].Attempts != 1 {
		t.Fatalf("attempts = %d", list[0].Attempts)
	}
	if err = s.MarkHistoryBlock(time.Unix(3000, 0), 10); err != nil {
		t.Fatal(err)
	}
	if m = s.HistoryMeta(); m.Idle != 0 || m.Percent != 40 {
		t.Fatalf("block must reset idle and keep percent: %+v", m)
	}
	if err = s.Clear(); err != nil {
		t.Fatal(err)
	}
	if list, _ = s.PendingHistory(); len(list) != 0 || s.HistoryMeta() != (HistoryMeta{}) {
		t.Fatal("clear kept history bookkeeping")
	}
}

func TestOfficialChatIsRenamedOnOpen(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.Update("0@s.whatsapp.net", func(c *Chat) { c.Name = "+0" }); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err = Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	c, err := s.Get("0@s.whatsapp.net")
	if err != nil || c.Name != "WhatsApp" {
		t.Fatalf("name = %q %v", c.Name, err)
	}
}
