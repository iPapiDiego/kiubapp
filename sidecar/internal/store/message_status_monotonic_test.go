package store

import "testing"

func TestMessageStatusNeverRegresses(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, test := range []struct{ current, incoming, want string }{
		{"read", "sent", "read"}, {"delivered", "failed", "delivered"},
		{"sent", "failed", "sent"}, {"failed", "delivered", "delivered"},
		{"failed", "read", "read"}, {"pending", "failed", "failed"},
	} {
		m := Message{ID: test.current + test.incoming, ChatJID: "1@s.whatsapp.net", FromMe: true, Status: &test.current}
		if err := s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
		m.Status = &test.incoming
		if err := s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
		got, err := s.GetMessage(m.ChatJID, m.ID)
		if err != nil {
			t.Fatal(err)
		}
		if got.Status == nil || *got.Status != test.want {
			t.Errorf("%s -> %s: got %v, want %s", test.current, test.incoming, got.Status, test.want)
		}
	}
}

func TestUpdateMessageStatusIgnoresStaleOutcome(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	status := "pending"
	m := Message{ID: "out", ChatJID: "1@s.whatsapp.net", FromMe: true, Status: &status}
	if err := s.PutMessage(m); err != nil {
		t.Fatal(err)
	}
	for _, next := range []string{"read", "failed"} {
		if _, err := s.UpdateMessageStatus(m.ChatJID, m.ID, next); err != nil {
			t.Fatal(err)
		}
	}
	got, err := s.GetMessage(m.ChatJID, m.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status == nil || *got.Status != "read" {
		t.Fatal("read receipt regressed")
	}
}
