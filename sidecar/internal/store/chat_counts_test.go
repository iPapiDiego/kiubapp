package store

import "testing"

func TestChatCounts(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	const chat = "123@s.whatsapp.net"
	for _, m := range []Message{
		{ID: "1", ChatJID: chat, Kind: "image", Starred: true},
		{ID: "2", ChatJID: chat, Kind: "video"},
		{ID: "3", ChatJID: chat, Kind: "text", Starred: true},
		{ID: "4", ChatJID: chat, Kind: "document"},
		{ID: "5", ChatJID: "456@s.whatsapp.net", Kind: "image", Starred: true},
	} {
		m.Reactions = []Reaction{}
		if err := s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	media, starred, err := s.ChatCounts(chat)
	if err != nil || media != 2 || starred != 2 {
		t.Fatalf("counts = %d %d %v", media, starred, err)
	}
	media, starred, err = s.ChatCounts("789@s.whatsapp.net")
	if err != nil || media != 0 || starred != 0 {
		t.Fatalf("empty counts = %d %d %v", media, starred, err)
	}
}
