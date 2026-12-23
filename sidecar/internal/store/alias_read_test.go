package store

import "testing"

func TestMessageReadsFollowPersistedAlias(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	lid, pn := "123@lid", "123@s.whatsapp.net"
	if _, err = s.Update(lid, func(c *Chat) { c.Last = &Last{Timestamp: 1, Preview: "synthetic", ID: "m"} }); err != nil {
		t.Fatal(err)
	}
	if err = s.PutMessage(Message{ID: "m", ChatJID: lid, Timestamp: 1, Kind: "text"}); err != nil {
		t.Fatal(err)
	}
	if moved, err := s.MergeChat(lid, pn); err != nil || !moved {
		t.Fatalf("merge: %v %v", moved, err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	page, err := s.ListMessages(lid, 10, nil)
	if err != nil || len(page.Messages) != 1 || page.Messages[0].ChatJID != pn {
		t.Fatalf("alias read: %+v %v", page, err)
	}
	if err = s.Clear(); err != nil {
		t.Fatal(err)
	}
	var n int
	if err = s.db.QueryRow("SELECT COUNT(*) FROM chat_aliases").Scan(&n); err != nil || n != 0 {
		t.Fatalf("alias cleanup: %d %v", n, err)
	}
}
