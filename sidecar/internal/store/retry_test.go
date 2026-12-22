package store

import (
	"bytes"
	"encoding/json"
	"testing"
)

func TestRetryPayloadIsStoredButNotExposed(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	payload := []byte("synthetic retry payload")
	status := "failed"
	msg := Message{ID: "id", ChatJID: "123@s.whatsapp.net", FromMe: true, Kind: "text", Status: &status, ClientID: "client", RetryPayload: payload}
	if err := s.PutMessage(msg); err != nil {
		t.Fatal(err)
	}
	stored, err := s.FindClient("client")
	if err != nil || !bytes.Equal(stored.RetryPayload, payload) {
		t.Fatalf("payload not retained: %v", err)
	}
	b, err := json.Marshal(stored)
	if err != nil || bytes.Contains(b, []byte("retry_payload")) {
		t.Fatalf("payload exposed in JSON: %v", err)
	}
}
