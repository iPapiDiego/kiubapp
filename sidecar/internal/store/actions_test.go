package store

import "testing"

func actionsStore(t *testing.T) *Store {
	t.Helper()
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

func TestReceiptsOnlyForOwnMessagesAndLeaveWithThem(t *testing.T) {
	s := actionsStore(t)
	text := "a"
	for id, mine := range map[string]bool{"mine": true, "theirs": false} {
		if err := s.PutMessage(Message{ID: id, ChatJID: "1@g.us", FromMe: mine, Kind: "text", Text: &text, Timestamp: 1}); err != nil {
			t.Fatal(err)
		}
		if err := s.PutReceipt("1@g.us", id, "2@s.whatsapp.net", "delivered", 5); err != nil {
			t.Fatal(err)
		}
	}
	if rows, _ := s.Receipts("1@g.us", "theirs"); len(rows) != 0 {
		t.Fatal(rows)
	}
	if rows, _ := s.Receipts("1@g.us", "mine"); len(rows) != 1 || rows[0].DeliveredAt != 5 {
		t.Fatal(rows)
	}
	if _, _, err := s.DeleteForMe("1@g.us", "mine"); err != nil {
		t.Fatal(err)
	}
	if rows, _ := s.Receipts("1@g.us", "mine"); len(rows) != 0 || !s.DeletedForMe("1@g.us", "mine") {
		t.Fatal(rows)
	}
}

func TestDeleteForMeShowsThePreviousMessageInTheRow(t *testing.T) {
	s := actionsStore(t)
	for i, id := range []string{"first", "last"} {
		text := id
		if err := s.PutMessage(Message{ID: id, ChatJID: "1@s.whatsapp.net", Kind: "text", Text: &text, Timestamp: int64(i + 1)}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.Update("1@s.whatsapp.net", func(c *Chat) { c.Last = &Last{ID: "last", Preview: "last", Timestamp: 2} }); err != nil {
		t.Fatal(err)
	}
	row, _, err := s.DeleteForMe("1@s.whatsapp.net", "last")
	if err != nil || row == nil || row.Last.ID != "first" || row.Last.Preview != "first" {
		t.Fatalf("%+v %v", row, err)
	}
}
