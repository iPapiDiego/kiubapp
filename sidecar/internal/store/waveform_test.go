package store

import (
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
)

func TestNormalizeWaveformBounds(t *testing.T) {
	if got := NormalizeWaveform([]byte{0, 50, 200}); len(got) != 3 || got[1] != 50 || got[2] != 100 {
		t.Fatalf("clamp: %v", got)
	}
	for _, raw := range [][]byte{nil, make([]byte, 64), append(make([]byte, 64), 9)} {
		if got := NormalizeWaveform(raw); got != nil {
			t.Fatalf("expected discard, got %v", got)
		}
	}
}

func TestStoredAudioRecoversWaveformWithoutRewriting(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat := "123@s.whatsapp.net"
	if err = s.PutMessage(Message{ID: "a", ChatJID: chat, Timestamp: 10, Kind: "voice", Media: &Media{Duration: 5}}); err != nil {
		t.Fatal(err)
	}
	if err = s.SaveMedia(chat, "a", &waE2E.Message{AudioMessage: &waE2E.AudioMessage{Waveform: []byte{1, 2, 3}, Seconds: proto.Uint32(5)}}); err != nil {
		t.Fatal(err)
	}
	page, err := s.ListMessages(chat, 10, nil)
	if err != nil || len(page.Messages) != 1 || len(page.Messages[0].Media.Waveform) != 3 {
		t.Fatalf("recover: %+v %v", page.Messages, err)
	}
	stored, err := s.GetMessage(chat, "a")
	if err != nil || stored.Media.Waveform != nil {
		t.Fatalf("database was rewritten: %+v %v", stored.Media, err)
	}
}
