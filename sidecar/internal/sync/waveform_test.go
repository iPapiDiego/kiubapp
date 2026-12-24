package sync

import (
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
)

func TestClassifyKeepsBoundedAudioWaveform(t *testing.T) {
	got := classifyMessage(&waE2E.Message{AudioMessage: &waE2E.AudioMessage{Waveform: []byte{5, 255}}})
	if got.Media == nil || len(got.Media.Waveform) != 2 || got.Media.Waveform[1] != 100 {
		t.Fatalf("waveform: %+v", got.Media)
	}
}
