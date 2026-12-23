package store

import (
	"fmt"
	"testing"
)

func TestMessagesRetentionCursorAndDedupe(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for i := 0; i < 2001; i++ {
		m := Message{ID: fmt.Sprintf("%04d", i), ChatJID: "1@s.whatsapp.net", Timestamp: int64(i), Kind: "text"}
		if i == 2000 {
			m.ClientID = "fixture"
		}
		if err = s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	p, err := s.ListMessages("1@s.whatsapp.net", 100, nil)
	if err != nil || len(p.Messages) != 100 || p.Messages[0].Timestamp != 1901 || p.NextBefore == nil {
		t.Fatal("last page")
	}
	p2, err := s.ListMessages("1@s.whatsapp.net", 100, p.NextBefore)
	if err != nil || len(p2.Messages) != 100 || p2.Messages[99].Timestamp != 1900 {
		t.Fatal("previous page")
	}
	if _, err = s.GetMessage("1@s.whatsapp.net", "0000"); err != nil {
		t.Fatal("el mensaje 0000 debe seguir existiendo sin retención")
	}
	m, err := s.FindClient("fixture")
	if err != nil {
		t.Fatal(err)
	}
	m.ID = "replaced"
	if err = s.PutMessage(m); err != nil {
		t.Fatal(err)
	}
	if _, err = s.GetMessage(m.ChatJID, "2000"); err == nil {
		t.Fatal("dedupe")
	}
}
func TestMergeLID(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	lid := "123@lid"
	pn := "123@s.whatsapp.net"
	for _, jid := range []string{lid, pn} {
		if _, err = s.Update(jid, func(c *Chat) { c.Unread = 1 }); err != nil {
			t.Fatal(err)
		}
	}
	if err = s.PutMessage(Message{ID: "m1", ChatJID: lid, ClientID: "client", Timestamp: 1}); err != nil {
		t.Fatal(err)
	}
	if err = s.PutMessage(Message{ID: "m2", ChatJID: pn, Timestamp: 2}); err != nil {
		t.Fatal(err)
	}
	moved, err := s.MergeChat(lid, pn)
	if err != nil || !moved {
		t.Fatal("merge failed")
	}
	p, err := s.ListMessages(pn, 10, nil)
	if err != nil || len(p.Messages) != 2 || p.Messages[0].ChatJID != pn {
		t.Fatal("message migration")
	}
	if _, err = s.FindClient("client"); err != nil {
		t.Fatal("client id lost")
	}
	if _, err = s.Get(lid); err == nil {
		t.Fatal("lid remains")
	}
}

func TestGalleryCursor(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for i := 0; i < 4; i++ {
		m := Message{ID: fmt.Sprint(i), ChatJID: "1@s.whatsapp.net", Timestamp: int64(i), Kind: "image", Starred: i%2 == 0}
		if err = s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	p, err := s.Gallery([]string{"image"}, nil, false, 2, nil)
	if err != nil || len(p.Items) != 2 || p.NextBefore == nil || p.Items[0].Message.ID != "3" {
		t.Fatal("gallery page")
	}
	q, err := s.Gallery([]string{"image"}, nil, false, 2, p.NextBefore)
	if err != nil || len(q.Items) != 2 || q.Items[0].Message.ID != "1" || q.NextBefore != nil {
		t.Fatal("gallery cursor")
	}
	if _, err = s.Gallery([]string{"video"}, nil, false, 2, p.NextBefore); err == nil {
		t.Fatal("cursor filter")
	}
	q, err = s.Gallery(nil, nil, true, 10, nil)
	if err != nil || len(q.Items) != 2 {
		t.Fatal("starred")
	}
}
