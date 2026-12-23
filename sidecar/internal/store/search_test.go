package store

import "testing"

func TestSearchMessagesNormalizationPaginationAndScope(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat, other := "123@s.whatsapp.net", "456@s.whatsapp.net"
	text, caption, wildcard := "CAMIÓN azul", "otro camión", "literal %_ aquí"
	for _, m := range []Message{
		{ID: "a", ChatJID: chat, Timestamp: 1, Kind: "text", Text: &text},
		{ID: "b", ChatJID: chat, Timestamp: 2, Kind: "image", Caption: &caption},
		{ID: "c", ChatJID: chat, Timestamp: 3, Kind: "text", Text: &wildcard},
		{ID: "deleted", ChatJID: chat, Timestamp: 4, Kind: "deleted", Text: &text},
		{ID: "other", ChatJID: other, Timestamp: 5, Kind: "text", Text: &text},
	} {
		if err := s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	page, err := s.SearchMessages(chat, "  camion  ", 1, nil)
	if err != nil || len(page.Results) != 1 || page.Results[0].ID != "b" || page.NextCursor == nil {
		t.Fatalf("first page: %+v %v", page, err)
	}
	page, err = s.SearchMessages(chat, "camion", 1, page.NextCursor)
	if err != nil || len(page.Results) != 1 || page.Results[0].ID != "a" || page.NextCursor != nil {
		t.Fatalf("second page: %+v %v", page, err)
	}
	page, err = s.SearchMessages(chat, "%_", 10, nil)
	if err != nil || len(page.Results) != 1 || page.Results[0].ID != "c" {
		t.Fatalf("literal wildcard: %+v %v", page, err)
	}
	for _, tc := range []struct {
		query string
		limit int
	}{{"a", 1}, {"ab", 0}, {"ab", 101}} {
		if _, err := s.SearchMessages(chat, tc.query, tc.limit, nil); err == nil {
			t.Fatal("accepted invalid search")
		}
	}
	around, err := s.MessagesAround(chat, "a", 3)
	if err != nil || len(around.Messages) == 0 || around.Messages[0].ID != "a" {
		t.Fatalf("around: %+v %v", around, err)
	}
}
