package store

import (
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
)

func TestStoredStickerRecoversSoundFromDescriptor(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat := "123@s.whatsapp.net"
	// Guardado antes de este cambio: la fila no dice que tenga sonido.
	if err = s.PutMessage(Message{ID: "s", ChatJID: chat, Timestamp: 10, Kind: "sticker", Media: &Media{MIME: "image/webp"}}); err != nil {
		t.Fatal(err)
	}
	if err = s.SaveMedia(chat, "s", &waE2E.Message{StickerMessage: &waE2E.StickerMessage{Audio: &waE2E.StickerMessage_AudioMessage{
		AudioMessage: &waE2E.AudioMessage{Seconds: proto.Uint32(3), DirectPath: proto.String("/v/sound"), MediaKey: []byte{1}}}}}); err != nil {
		t.Fatal(err)
	}
	check := func(name string, m *Media) {
		t.Helper()
		if m == nil || !m.HasSound || m.Duration != 3 {
			t.Fatalf("%s: %+v", name, m)
		}
	}
	page, err := s.ListMessages(chat, 10, nil)
	if err != nil || len(page.Messages) != 1 {
		t.Fatal(err)
	}
	check("list", page.Messages[0].Media)
	around, err := s.MessagesAround(chat, "s", 10)
	if err != nil {
		t.Fatal(err)
	}
	check("around", around.Messages[0].Media)
	one, err := s.GetMessage(chat, "s")
	if err != nil {
		t.Fatal(err)
	}
	check("get", one.Media)
}
