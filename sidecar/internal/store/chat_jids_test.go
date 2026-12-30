package store

import (
	"context"
	"testing"
)

func TestChatJIDsSnapshot(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err = s.Update("51999000001@s.whatsapp.net", func(c *Chat) { c.Name = "Alba" }); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Update("123@lid", func(c *Chat) { c.Name = "Bruno" }); err != nil {
		t.Fatal(err)
	}
	ids, err := s.ChatJIDs(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(ids) != 2 || !ids["123@lid"] || !ids["51999000001@s.whatsapp.net"] {
		t.Fatal("missing JIDs")
	}
}
