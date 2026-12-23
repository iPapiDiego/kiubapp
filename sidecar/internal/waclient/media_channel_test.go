package waclient

import (
	"bytes"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
	chatsync "whatsapp-app/sidecar/internal/sync"
)

// Canal sin clave ni hash cifrado conserva el descriptor usado por DownloadToFile.
func TestChannelImageSourceCanBeDownloaded(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	engine := chatsync.Engine{Store: s, Emit: func(string, any) {}}
	chat := types.NewJID("synthetic", types.NewsletterServer)
	info := types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: chat}, ID: "synthetic", Timestamp: time.Unix(1, 0)}
	payload := []byte("synthetic image")
	source := &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg"), DirectPath: proto.String("/synthetic"), FileLength: proto.Uint64(uint64(len(payload))), FileSHA256: bytes.Repeat([]byte{1}, 32)}}
	engine.Handle(&events.Message{Info: info, Message: source})
	saved, err := s.Media(chat.String(), info.ID)
	if err != nil {
		t.Fatal("descriptor not persisted")
	}
	file := downloadable(saved)
	fakeDownload := func(msg whatsmeow.DownloadableMessage) []byte {
		if msg == nil || msg.GetDirectPath() != "/synthetic" || len(msg.GetMediaKey()) != 0 || len(msg.GetFileEncSHA256()) != 0 {
			return nil
		}
		return payload
	}
	if !bytes.Equal(fakeDownload(file), payload) {
		t.Fatal("channel descriptor cannot be downloaded")
	}
}
