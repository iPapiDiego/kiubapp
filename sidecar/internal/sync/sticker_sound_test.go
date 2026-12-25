package sync

import (
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
)

func soundSticker() *waE2E.StickerMessage {
	return &waE2E.StickerMessage{Mimetype: proto.String("image/webp"), Audio: &waE2E.StickerMessage_AudioMessage{
		AudioMessage: &waE2E.AudioMessage{Mimetype: proto.String("audio/ogg; codecs=opus"), Seconds: proto.Uint32(3),
			DirectPath: proto.String("/v/sound"), MediaKey: []byte{1}}}}
}

func TestClassifyMarksStickerWithSound(t *testing.T) {
	for name, message := range map[string]*waE2E.Message{
		"plain": {StickerMessage: soundSticker()},
		"audio sticker wrapper": {AudioStickerMessage: &waE2E.FutureProofMessage{
			Message: &waE2E.Message{StickerMessage: soundSticker()}}},
	} {
		got := classifyMessage(message)
		if got.Kind != "sticker" || got.Media == nil || !got.Media.HasSound || got.Media.Duration != 3 {
			t.Fatalf("%s: %+v", name, got.Media)
		}
		if got.Core.GetStickerMessage().GetAudioMessage() == nil {
			t.Fatalf("%s: the stored descriptor lost the sound", name)
		}
	}
	silent := classifyMessage(&waE2E.Message{StickerMessage: &waE2E.StickerMessage{Mimetype: proto.String("image/webp")}})
	if silent.Media.HasSound {
		t.Fatal("silent sticker marked with sound")
	}
}
