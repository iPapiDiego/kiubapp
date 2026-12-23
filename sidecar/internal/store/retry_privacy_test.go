package store

import (
	"bytes"
	"testing"
)

func TestRetryPayloadRetentionAndRemoval(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat, payload := "123@s.whatsapp.net", []byte("sensitive synthetic payload")
	pending, sent := "pending", "sent"
	put := func(id string, status *string) {
		t.Helper()
		if err := s.PutMessage(Message{ID: id, ChatJID: chat, FromMe: true, Kind: "text", Status: status, RetryPayload: payload}); err != nil {
			t.Fatal(err)
		}
	}
	check := func(id string, present bool) {
		t.Helper()
		var has bool
		if err := s.db.QueryRow(`SELECT json_type(data,'$.retry_payload') IS NOT NULL FROM messages WHERE chat_jid=? AND id=?`, chat, id).Scan(&has); err != nil {
			t.Fatal(err)
		}
		if has != present {
			t.Fatalf("%s: payload present=%v, want %v", id, has, present)
		}
	}
	put("failure", &pending)
	if _, err := s.UpdateMessageStatus(chat, "failure", "failed"); err != nil {
		t.Fatal(err)
	}
	check("failure", true)
	if _, err := s.React(chat, "failure", "actor", "👍", true); err != nil {
		t.Fatal(err)
	}
	check("failure", true)
	stored, err := s.GetMessage(chat, "failure")
	if err != nil || !bytes.Equal(stored.RetryPayload, payload) {
		t.Fatalf("payload lost: %v", err)
	}
	// Rewrites that omit the payload must preserve it while the state is failed.
	stored.RetryPayload = nil
	if err := s.PutMessage(stored); err != nil {
		t.Fatal(err)
	}
	check("failure", true)
	stored.Kind = "deleted"
	if err := s.PutMessage(stored); err != nil {
		t.Fatal(err)
	}
	check("failure", false)
	put("failure", &pending)
	check("failure", false)
	deleted, err := s.GetMessage(chat, "failure")
	if err != nil || deleted.Kind != "deleted" {
		t.Fatalf("late write revived deletion: %+v %v", deleted, err)
	}
	for _, receipt := range []string{"sent", "delivered", "read"} {
		put(receipt, &pending)
		if _, err := s.UpdateMessageStatus(chat, receipt, receipt); err != nil {
			t.Fatal(err)
		}
		check(receipt, false)
		// A late stale write must not restore the previously captured bytes.
		put(receipt, &pending)
		check(receipt, false)
	}
	put("already-sent", &sent)
	check("already-sent", false)
	// A reaction also sanitizes legacy terminal rows that still carry a payload.
	if _, err := s.db.Exec(`UPDATE messages SET data=json_set(data,'$.retry_payload','cHJpdmF0ZQ==') WHERE chat_jid=? AND id='already-sent'`, chat); err != nil {
		t.Fatal(err)
	}
	if _, err := s.React(chat, "already-sent", "actor", "👍", true); err != nil {
		t.Fatal(err)
	}
	check("already-sent", false)
	put("no-status", nil)
	check("no-status", false)
}
