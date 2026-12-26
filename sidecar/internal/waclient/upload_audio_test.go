package waclient

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/protocol"
)

// audioTestWav arma un WAV PCM mono de 8 kHz y 8 bits con la duración pedida.
func audioTestWav(seconds int) []byte {
	chunk := func(id string, payload []byte) []byte {
		out := make([]byte, 8, 8+len(payload))
		copy(out, id)
		out[4] = byte(len(payload))
		out[5] = byte(len(payload) >> 8)
		out[6] = byte(len(payload) >> 16)
		out[7] = byte(len(payload) >> 24)
		return append(out, payload...)
	}
	fmtPayload := make([]byte, 16)
	fmtPayload[0], fmtPayload[2], fmtPayload[12], fmtPayload[14] = 1, 1, 1, 8
	for i, v := range []byte{0x40, 0x1f, 0x00, 0x00} { // 8000
		fmtPayload[4+i] = v
		fmtPayload[8+i] = v
	}
	body := append([]byte("WAVE"), chunk("fmt ", fmtPayload)...)
	body = append(body, chunk("data", make([]byte, 8000*seconds))...)
	out := make([]byte, 8, 8+len(body))
	copy(out, "RIFF")
	out[4] = byte(len(body))
	out[5] = byte(len(body) >> 8)
	out[6] = byte(len(body) >> 16)
	out[7] = byte(len(body) >> 24)
	return append(out, body...)
}

type audioUploadNet struct {
	data []byte
	sent *waE2E.Message
}

func (f *audioUploadNet) net() *mediaNet {
	return &mediaNet{
		own: types.NewJID("999", types.DefaultUserServer),
		upload: func(_ context.Context, data []byte, kind whatsmeow.MediaType) (whatsmeow.UploadResponse, error) {
			f.data = append([]byte(nil), data...)
			return whatsmeow.UploadResponse{FileLength: uint64(len(data))}, nil
		},
		send: func(_ context.Context, _ types.JID, body *waE2E.Message, _ ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
			f.sent = body
			return whatsmeow.SendResponse{}, nil
		},
	}
}

func uploadAudioForTest(t *testing.T, name string, data []byte) (*Client, types.JID, protocol.MediaArgs, *audioUploadNet) {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	id := "a4d278af-4338-4c13-9861-8902f7d0f40e"
	chat := "123@s.whatsapp.net"
	kind := "audio"
	a := protocol.MediaArgs{ChatJID: &chat, Path: &path, Kind: &kind, ClientID: &id}
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	return c, types.NewJID("123", types.DefaultUserServer), a, &audioUploadNet{}
}

func storedMedia(t *testing.T, c *Client, jid types.JID) (kind string, mime string, seconds uint32) {
	t.Helper()
	page, err := c.chats.ListMessages(jid.String(), 10, nil)
	if err != nil || len(page.Messages) != 1 || page.Messages[0].Media == nil {
		t.Fatalf("stored message = %+v, %v", page, err)
	}
	m := page.Messages[0]
	return m.Kind, m.Media.MIME, m.Media.Duration
}

func TestAudioUploadCarriesDurationInMessageAndStore(t *testing.T) {
	c, jid, a, f := uploadAudioForTest(t, "nota.wav", audioTestWav(2))
	if _, err := c.sendMediaOnce(context.Background(), jid, a, f.net()); err != nil {
		t.Fatalf("send: %v", err)
	}
	if f.sent == nil || f.sent.AudioMessage == nil || f.sent.AudioMessage.Seconds == nil || *f.sent.AudioMessage.Seconds != 2 {
		t.Fatalf("AudioMessage.Seconds = %v", f.sent.GetAudioMessage().GetSeconds())
	}
	kind, mime, seconds := storedMedia(t, c, jid)
	if kind != "audio" || mime != "audio/wav" || seconds != 2 {
		t.Fatalf("stored = kind %q mime %q duration %d", kind, mime, seconds)
	}
}

func TestAudioUploadWithoutKnownDurationStillSends(t *testing.T) {
	// Ogg mínimo válido para la detección pero sin páginas con granule utilizable.
	data := make([]byte, 64)
	copy(data, "OggS")
	copy(data[28:], "OpusHead")
	c, jid, a, f := uploadAudioForTest(t, "sin-duracion.ogg", data)
	if _, err := c.sendMediaOnce(context.Background(), jid, a, f.net()); err != nil {
		t.Fatalf("send without duration: %v", err)
	}
	if f.sent == nil || f.sent.AudioMessage == nil {
		t.Fatal("audio message not sent")
	}
	if f.sent.AudioMessage.Seconds != nil {
		t.Fatalf("unknown duration set Seconds = %d", *f.sent.AudioMessage.Seconds)
	}
	_, mime, seconds := storedMedia(t, c, jid)
	if mime != "audio/ogg; codecs=opus" || seconds != 0 {
		t.Fatalf("stored = mime %q duration %d", mime, seconds)
	}
}
