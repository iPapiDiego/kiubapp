package store

import "testing"

func TestSenderGroupsAndMessages(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.Update("123@g.us", func(c *Chat) { c.Name, c.Kind = "Grupo", "group" }); err != nil {
		t.Fatal(err)
	}
	put := func(id, sender string, ts int64) {
		text := "hola " + id
		if err := s.PutMessage(Message{ID: id, ChatJID: "123@g.us", SenderJID: sender, Kind: "text", Text: &text, Timestamp: ts}); err != nil {
			t.Fatal(err)
		}
	}
	put("a", "34611@s.whatsapp.net", 1)
	put("b", "9000@lid", 2)
	put("c", "otro@s.whatsapp.net", 3)
	both := []string{"34611@s.whatsapp.net", "9000@lid"}
	groups, err := s.SenderGroups(both)
	if err != nil || len(groups) != 1 || groups[0].Name != "Grupo" {
		t.Fatalf("grupos: %+v %v", groups, err)
	}
	first, err := s.MessagesBySender("123@g.us", both, 1, nil)
	if err != nil || len(first.Results) != 1 || first.Results[0].ID != "b" || first.NextCursor == nil {
		t.Fatalf("primera página: %+v %v", first, err)
	}
	second, err := s.MessagesBySender("123@g.us", both, 1, first.NextCursor)
	if err != nil || len(second.Results) != 1 || second.Results[0].ID != "a" || second.NextCursor != nil {
		t.Fatalf("segunda página: %+v %v", second, err)
	}
}
