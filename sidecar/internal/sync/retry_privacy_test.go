package sync

import (
	"testing"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/store"
)

func TestPlayedReceiptAndRevokeClearRetryPayload(t *testing.T) {
	s, e, _, jid := newPreviewHarness(t)
	status := "failed"
	for _, id := range []string{"played", "deleted"} {
		if err := s.PutMessage(store.Message{ID: id, ChatJID: jid.String(), SenderJID: jid.String(), FromMe: true, Kind: "text", Status: &status, RetryPayload: []byte("private")}); err != nil {
			t.Fatal(err)
		}
	}
	e.receipt(&events.Receipt{MessageSource: types.MessageSource{Chat: jid}, MessageIDs: []types.MessageID{"played"}, Type: types.ReceiptTypePlayed})
	m, err := s.GetMessage(jid.String(), "played")
	if err != nil || m.Status == nil || *m.Status != "read" || len(m.RetryPayload) != 0 {
		t.Fatalf("played: %+v %v", m, err)
	}
	e.applyRevoke(jid, "deleted")
	m, err = s.GetMessage(jid.String(), "deleted")
	if err != nil || m.Kind != "deleted" || len(m.RetryPayload) != 0 {
		t.Fatalf("revoke: %+v %v", m, err)
	}
}
