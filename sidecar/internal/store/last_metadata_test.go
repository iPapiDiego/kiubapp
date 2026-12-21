package store

import (
	"testing"
)

func TestLegacyLastMetadataBackfilledOnOpenAndList(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	group := "123@g.us"
	direct := "456@s.whatsapp.net"
	selfGroup := "789@g.us"
	duration := uint32(9)
	for _, tc := range []struct {
		jid string
		msg Message
	}{
		{group, Message{ID: "g1", ChatJID: group, Kind: "audio", SenderName: "Ana", FromMe: false, Media: &Media{Duration: 14}}},
		{direct, Message{ID: "d1", ChatJID: direct, Kind: "voice", SenderName: "Luis", FromMe: false, Media: &Media{Duration: 12}}},
		{selfGroup, Message{ID: "s1", ChatJID: selfGroup, Kind: "video", SenderName: "Yo", FromMe: true, Media: &Media{Duration: duration}}},
	} {
		if err = s.PutMessage(tc.msg); err != nil {
			t.Fatal(err)
		}
		legacy := Chat{JID: tc.jid, Name: "Chat", Kind: "direct", Last: &Last{Preview: "viejo", FromMe: tc.msg.FromMe, Timestamp: 10, ID: tc.msg.ID}}
		if tc.jid == group || tc.jid == selfGroup {
			legacy.Kind = "group"
		}
		if err = s.put(legacy); err != nil {
			t.Fatal(err)
		}
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	checks := []struct {
		jid, kind, sender string
		duration          *uint32
	}{
		{group, "audio", "Ana", ptrUint32(14)},
		{direct, "voice", "", ptrUint32(12)},
		{selfGroup, "video", "", ptrUint32(9)},
	}
	for _, tc := range checks {
		chat, err := s.Get(tc.jid)
		if err != nil || chat.Last == nil {
			t.Fatalf("get %s: %+v, %v", tc.jid, chat.Last, err)
		}
		assertLastFields(t, tc.jid, chat.Last, tc.kind, tc.sender, tc.duration)
	}
	page, err := s.List(Query{Filter: "all", Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	for _, chat := range page.Chats {
		for _, tc := range checks {
			if chat.JID == tc.jid {
				assertLastFields(t, tc.jid+" list", chat.Last, tc.kind, tc.sender, tc.duration)
			}
		}
	}
	// Also repaired in memory when an old row appears after opening.
	injected := "999@g.us"
	if err = s.PutMessage(Message{ID: "i1", ChatJID: injected, Kind: "voice", SenderName: "Eva", Media: &Media{Duration: 3}}); err != nil {
		t.Fatal(err)
	}
	if err = s.put(Chat{JID: injected, Name: "Grupo", Kind: "group", Last: &Last{Preview: "viejo", Timestamp: 20, ID: "i1"}}); err != nil {
		t.Fatal(err)
	}
	page, err = s.List(Query{Filter: "all", Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, chat := range page.Chats {
		if chat.JID == injected {
			found = true
			assertLastFields(t, "injected", chat.Last, "voice", "Eva", ptrUint32(3))
		}
	}
	if !found {
		t.Fatal("injected chat missing")
	}
}

func ptrUint32(v uint32) *uint32 { return &v }

func assertLastFields(t *testing.T, label string, last *Last, kind, sender string, duration *uint32) {
	t.Helper()
	if last == nil || last.Kind != kind || last.SenderName != sender {
		t.Fatalf("%s last = %+v", label, last)
	}
	if duration == nil {
		if last.Duration != nil {
			t.Fatalf("%s duration = %v", label, *last.Duration)
		}
		return
	}
	if last.Duration == nil || *last.Duration != *duration {
		t.Fatalf("%s duration = %v", label, last.Duration)
	}
}
