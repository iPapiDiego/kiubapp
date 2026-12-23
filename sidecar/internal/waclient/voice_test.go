package waclient

import (
	"context"
	"go.mau.fi/whatsmeow/types"
	"testing"
	"whatsapp-app/sidecar/internal/protocol"

	"go.mau.fi/whatsmeow"
)

func TestVoiceMessageUsesPTTDurationAndWaveform(t *testing.T) {
	waveform := make([]byte, 64)
	waveform[1] = 50
	body := buildMediaMessage("audio", "audio/ogg; codecs=opus", "voice.ogg", nil, whatsmeow.UploadResponse{})
	applyVoiceMetadata(body, 13, waveform)
	if !body.AudioMessage.GetPTT() || body.AudioMessage.GetSeconds() != 13 || body.AudioMessage.GetMimetype() != "audio/ogg; codecs=opus" || len(body.AudioMessage.Waveform) != 64 || body.AudioMessage.Waveform[1] != 50 {
		t.Fatal("invalid voice metadata")
	}
	waveform[1] = 99
	if body.AudioMessage.Waveform[1] != 50 {
		t.Fatal("waveform aliases caller memory")
	}
}

func TestVoiceOfflineStoresFailedMessage(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	jid, err := types.ParseJID("123@s.whatsapp.net")
	if err != nil {
		t.Fatal(err)
	}
	clientID, path, kind := "a4d278af-4338-4c13-9861-8902f7d0f40e", "/tmp/synthetic.ogg", "audio"
	seconds := uint32(1)
	_, err = c.sendVoice(context.Background(), jid, protocol.MediaArgs{ClientID: &clientID, Path: &path, Kind: &kind, Seconds: &seconds, Waveform: make([]byte, 64)})
	if err == nil {
		t.Fatal("offline send unexpectedly succeeded")
	}
	item, err := c.chats.FindClient(clientID)
	if err != nil || item.Status == nil || *item.Status != "failed" || item.Kind != "voice" {
		t.Fatalf("failed message was not retained: %v", err)
	}
}
