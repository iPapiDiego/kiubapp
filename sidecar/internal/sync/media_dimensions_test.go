package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func TestClassifyMediaDimensions(t *testing.T) {
	cases := []struct {
		name      string
		message   *waE2E.Message
		wantW     uint32
		wantH     uint32
		wantMedia bool
	}{
		{"image valid", &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Width: proto.Uint32(1280), Height: proto.Uint32(720)}}, 1280, 720, true},
		{"video valid", &waE2E.Message{VideoMessage: &waE2E.VideoMessage{Width: proto.Uint32(640), Height: proto.Uint32(360)}}, 640, 360, true},
		{"sticker valid", &waE2E.Message{StickerMessage: &waE2E.StickerMessage{Width: proto.Uint32(512), Height: proto.Uint32(512)}}, 512, 512, true},
		{"ptv valid", &waE2E.Message{PtvMessage: &waE2E.VideoMessage{Width: proto.Uint32(480), Height: proto.Uint32(854)}}, 480, 854, true},
		{"image zero", &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Width: proto.Uint32(0), Height: proto.Uint32(720)}}, 0, 0, true},
		{"video absurd", &waE2E.Message{VideoMessage: &waE2E.VideoMessage{Width: proto.Uint32(20001), Height: proto.Uint32(720)}}, 0, 0, true},
		{"sticker absurd", &waE2E.Message{StickerMessage: &waE2E.StickerMessage{Width: proto.Uint32(100), Height: proto.Uint32(20001)}}, 0, 0, true},
		{"image limit", &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Width: proto.Uint32(20000), Height: proto.Uint32(20000)}}, 20000, 20000, true},
	}
	for _, tc := range cases {
		classified := classifyMessage(tc.message)
		if !tc.wantMedia || classified.Media == nil {
			t.Fatalf("%s: expected media descriptor", tc.name)
		}
		if classified.Media.Width != tc.wantW || classified.Media.Height != tc.wantH {
			t.Fatalf("%s: got %d×%d, want %d×%d", tc.name, classified.Media.Width, classified.Media.Height, tc.wantW, tc.wantH)
		}
	}
}

func TestLiveAndHistoryPersistMediaDimensions(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	e := Engine{Store: s, Emit: func(string, any) {}}
	chat := types.NewJID("123", types.DefaultUserServer)
	info := types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: chat}, ID: "live-photo", Timestamp: time.Unix(10, 0)}
	e.Handle(&events.Message{Info: info, Message: &waE2E.Message{ImageMessage: &waE2E.ImageMessage{
		Mimetype: proto.String("image/jpeg"), Width: proto.Uint32(1600), Height: proto.Uint32(900),
	}}})
	live, err := s.GetMessage(chat.String(), "live-photo")
	if err != nil || live.Media == nil || live.Media.Width != 1600 || live.Media.Height != 900 {
		t.Fatalf("live dimensions not stored: %+v, %v", live.Media, err)
	}
	e.Handle(historyChunk(webEntry("hist-video", 50, &waE2E.Message{VideoMessage: &waE2E.VideoMessage{
		Mimetype: proto.String("video/mp4"), Width: proto.Uint32(720), Height: proto.Uint32(1280),
	}})))
	history, err := s.GetMessage("123@g.us", "hist-video")
	if err != nil || history.Media == nil || history.Media.Width != 720 || history.Media.Height != 1280 {
		t.Fatalf("history dimensions not stored: %+v, %v", history.Media, err)
	}
}
