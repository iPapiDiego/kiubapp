package store

import (
	"testing"
	"time"
)

func putChat(t *testing.T, s *Store, jid string, at int64, unread int) {
	t.Helper()
	if _, err := s.Update(jid, func(c *Chat) {
		c.Unread = unread
		if at > 0 {
			c.Last = &Last{ID: "m" + jid, Preview: "texto", Timestamp: at}
		}
	}); err != nil {
		t.Fatal(err)
	}
}

func TestCallsOrderAndPaginateTheChatList(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	a, b, c := "1@s.whatsapp.net", "2@s.whatsapp.net", "3@s.whatsapp.net"
	putChat(t, s, a, 100, 0)
	putChat(t, s, b, 200, 2)
	putChat(t, s, c, 0, 0)
	for id, call := range map[string]Call{"x": {ChatJID: a, Timestamp: 300}, "y": {ChatJID: c, Timestamp: 150}} {
		call.ID, call.Direction, call.Kind = id, "missed", "voice"
		if err = s.PutCall(call); err != nil {
			t.Fatal(err)
		}
	}
	var got []string
	var cursor *string
	for {
		page, err := s.List(Query{Filter: "all", Limit: 1, Cursor: cursor})
		if err != nil {
			t.Fatal(err)
		}
		for _, chat := range page.Chats {
			got = append(got, chat.JID)
		}
		if cursor = page.NextCursor; cursor == nil {
			break
		}
	}
	if len(got) != 3 || got[0] != a || got[1] != b || got[2] != c {
		t.Fatal(got)
	}
	row, err := s.Get(a)
	if err != nil || row.Call == nil || row.Call.Timestamp != 300 || row.Last.ID != "m"+a || row.Unread != 0 {
		t.Fatal(row, err)
	}
}

func TestCallsAreNeverHistoryAnchorsNorMessages(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	jid := "1@s.whatsapp.net"
	putChat(t, s, jid, 500, 0)
	if err = s.PutMessage(Message{ID: "m", ChatJID: jid, Timestamp: 500, Kind: "text"}); err != nil {
		t.Fatal(err)
	}
	if err = s.PutCall(Call{ID: "old", ChatJID: jid, Timestamp: 10, Direction: "missed", Kind: "voice"}); err != nil {
		t.Fatal(err)
	}
	anchor, err := s.HistoryAnchor(jid)
	if err != nil || anchor.ID != "m" {
		t.Fatal(anchor, err)
	}
	page, err := s.ListMessages(jid, 50, nil)
	if err != nil || len(page.Messages) != 1 || page.NextBefore != nil {
		t.Fatal(page, err)
	}
	calls, err := s.ChatCalls(jid)
	if err != nil || len(calls) != 1 {
		t.Fatal(calls, err)
	}
	if err = s.Clear(); err != nil {
		t.Fatal(err)
	}
	if calls, err = s.ChatCalls(jid); err != nil || len(calls) != 0 {
		t.Fatal(calls, err)
	}
}

func TestSavedCallsNeverCreateChatsAndFollowTheLIDMerge(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	jid := "34600000001@s.whatsapp.net"
	now := time.Now().Unix()
	if err = s.PutCall(Call{ID: "a", ChatJID: jid, Timestamp: now, Direction: "missed", Kind: "voice"}); err != nil {
		t.Fatal(err)
	}
	s.Close()
	if s, err = Open(dir); err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err = s.Get(jid); err == nil {
		t.Fatal("saved call created a chat")
	}
	putChat(t, s, jid, 500, 0)
	if row, err := s.Get(jid); err != nil || row.Call == nil {
		t.Fatal(row, err)
	}
	lid := "99@lid"
	if err = s.PutCall(Call{ID: "b", ChatJID: lid, Timestamp: now, Direction: "in", Kind: "video"}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.MergeF5(lid, jid); err != nil {
		t.Fatal(err)
	}
	if calls, err := s.ChatCalls(jid); err != nil || len(calls) != 2 {
		t.Fatal(calls, err)
	}
}
