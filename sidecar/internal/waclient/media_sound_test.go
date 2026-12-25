package waclient

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

func soundSource(sticker, sound string) *waE2E.Message {
	return &waE2E.Message{StickerMessage: &waE2E.StickerMessage{Mimetype: proto.String("image/webp"), DirectPath: proto.String(sticker),
		MediaKey: []byte{1}, FileEncSHA256: []byte{2}, FileSHA256: []byte{3}, FileLength: proto.Uint64(4),
		Audio: &waE2E.StickerMessage_AudioMessage{AudioMessage: &waE2E.AudioMessage{Mimetype: proto.String("audio/ogg; codecs=opus"),
			DirectPath: proto.String(sound), MediaKey: []byte{4}, FileEncSHA256: []byte{5}, FileSHA256: []byte{6}, FileLength: proto.Uint64(5),
			ContextInfo: &waE2E.ContextInfo{StanzaID: proto.String("secret-quote")}}}}}
}

func soundSticker(id string, age time.Duration) store.Message {
	return store.Message{ID: id, Kind: "sticker", Timestamp: time.Now().Add(-age).Unix(),
		Media: &store.Media{MIME: "image/webp", Size: 4}}
}

func TestStickerSoundUsesItsOwnCacheEntry(t *testing.T) {
	c := forwardClient(t)
	seed(t, c, soundSticker("s1", time.Hour), soundSource("/v/a", "/v/s"))
	image, _, err := c.media.Put(sourceChat, "s1", "image/webp", strings.NewReader("data"))
	if err != nil {
		t.Fatal(err)
	}
	sound, _, err := c.media.Put(media.SoundSpace+sourceChat, "s1", "audio/ogg; codecs=opus", strings.NewReader("sound"))
	if err != nil {
		t.Fatal(err)
	}
	var args protocol.MediaArgs
	raw := `{"chat_jid":"` + sourceChat + `","message_id":"s1","sound":true}`
	if err = json.Unmarshal([]byte(raw), &args); err != nil {
		t.Fatal(err)
	}
	got, err := c.mediaOperation(context.Background(), "media_download", args)
	if err != nil {
		t.Fatal(err)
	}
	result := got.(map[string]any)
	if result["path"] != sound || result["path"] == image || result["mime"] != "audio/ogg; codecs=opus" {
		t.Fatalf("%+v", result)
	}
	if err = c.media.Remove(sourceChat, "s1"); err != nil {
		t.Fatal(err)
	}
	if _, ok := c.media.Get(media.SoundSpace+sourceChat, "s1", "audio/ogg"); ok {
		t.Fatal("deleting the message kept the sound")
	}
}

func TestStickerWithoutSoundHasNothingToPlay(t *testing.T) {
	c := forwardClient(t)
	seed(t, c, soundSticker("s2", time.Hour), &waE2E.Message{StickerMessage: &waE2E.StickerMessage{}})
	yes := true
	chat, id := sourceChat, "s2"
	if _, err := c.mediaOperation(context.Background(), "media_download",
		protocol.MediaArgs{ChatJID: &chat, MessageID: &id, Sound: &yes}); err == nil {
		t.Fatal("expected an error")
	}
}

func TestForwardKeepsStickerSound(t *testing.T) {
	c := forwardClient(t)
	seed(t, c, soundSticker("s3", time.Hour), soundSource("/v/a?oe=7FFFFFFF", "/v/s?oe=7FFFFFFF"))
	f := &forwardFake{}
	if _, err := c.forward(context.Background(), forwardArgs("s3", destChat), f.net()); err != nil {
		t.Fatal(err)
	}
	sound := f.sent[0].GetStickerMessage().GetAudioMessage()
	if f.uploads != 0 || sound.GetDirectPath() != "/v/s?oe=7FFFFFFF" || sound.GetContextInfo() != nil {
		t.Fatalf("uploads=%d sound=%+v", f.uploads, sound)
	}
	row, err := c.chats.GetMessage(destChat, retryMessageID)
	if err != nil || !row.Media.HasSound {
		t.Fatalf("row %+v %v", row.Media, err)
	}
}

func TestForwardReuploadsExpiredStickerSoundFromCache(t *testing.T) {
	c := forwardClient(t)
	seed(t, c, soundSticker("s4", 60*24*time.Hour), soundSource("/v/a?oe=10000000", "/v/s?oe=10000000"))
	if _, _, err := c.media.Put(sourceChat, "s4", "image/webp", strings.NewReader("data")); err != nil {
		t.Fatal(err)
	}
	if _, _, err := c.media.Put(media.SoundSpace+sourceChat, "s4", "audio/ogg", strings.NewReader("sound")); err != nil {
		t.Fatal(err)
	}
	f := &forwardFake{}
	if _, err := c.forward(context.Background(), forwardArgs("s4", destChat), f.net()); err != nil {
		t.Fatal(err)
	}
	sent := f.sent[0].GetStickerMessage()
	if f.uploads != 2 || sent.GetDirectPath() != "/new" || sent.GetAudioMessage().GetDirectPath() != "/new" {
		t.Fatalf("uploads=%d body=%+v", f.uploads, sent)
	}
	if _, ok := c.media.Get(media.SoundSpace+destChat, retryMessageID, "audio/ogg"); !ok {
		t.Fatal("the copy has no cached sound")
	}
}
