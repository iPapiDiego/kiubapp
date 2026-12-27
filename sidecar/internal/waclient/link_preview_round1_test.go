package waclient

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"strings"
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

func TestLinkThumbnailFailureLeavesSentRowWithoutThumb(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid, sender := directChat(), &linkSender{}
	token := putPreview(t, c, linkURL, jpegThumb(t))
	rejectThumbWrites(t, c)
	if _, err := c.sendTextOnce(context.Background(), jid, jid, sendWithToken(t, jid, linkURL, token, nil), sender.send); err != nil {
		t.Fatal(err)
	}
	row := storedRow(t, c)
	if len(sender.bodies) != 1 || row.Status == nil || *row.Status != "sent" || row.Link == nil || row.Link.HasThumb {
		t.Fatalf("envío o fila incorrectos: %+v", row.Link)
	}
}
func TestLinkForwardCarriesImageDimensions(t *testing.T) {
	text := linkURL
	row := store.Message{Text: &text, Link: &store.LinkPreview{URL: linkURL, Domain: "example.com", Title: "Título", Width: 800, Height: 400, HasThumb: true}}
	body := textCopy(row, jpegThumb(t))
	msg := body.GetExtendedTextMessage()
	if msg.GetThumbnailWidth() != 800 || msg.GetThumbnailHeight() != 400 {
		t.Fatalf("dimensiones: %dx%d", msg.GetThumbnailWidth(), msg.GetThumbnailHeight())
	}
	c := clientWithFake(t, &fakeConnection{}, nil)
	chat := directChat().String()
	if _, err := c.storeForward(row, body, chat, "forwarded", "", nil); err != nil {
		t.Fatal(err)
	}
	stored, err := c.chats.GetMessage(chat, "forwarded")
	if err != nil || stored.Link == nil || stored.Link.Width != 800 || stored.Link.Height != 400 {
		t.Fatalf("fila reenviada: %+v, %v", stored.Link, err)
	}
}
func TestLinkAndPhotoMessageThumbKeepTheirSizes(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid := directChat()
	chat := jid.String()
	img := image.NewRGBA(image.Rect(0, 0, 800, 600))
	for y := 0; y < 600; y++ {
		for x := 0; x < 800; x++ {
			img.SetRGBA(x, y, color.RGBA{R: uint8(x / 4), G: uint8(y / 3), A: 255})
		}
	}
	var encoded bytes.Buffer
	if err := png.Encode(&encoded, img); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		id       string
		isLink   bool
		expected int
	}{{"link", true, 480}, {"photo", false, 256}} {
		row := store.Message{ID: tc.id, ChatJID: chat, Kind: "image", Media: &store.Media{HasThumb: true}}
		source := &waE2E.Message{ImageMessage: &waE2E.ImageMessage{JPEGThumbnail: encoded.Bytes()}}
		if tc.isLink {
			row.Kind = "text"
			row.Media = nil
			row.Link = &store.LinkPreview{URL: linkURL, HasThumb: true}
			source = &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{JPEGThumbnail: encoded.Bytes()}}
		}
		if err := c.chats.PutMessage(row); err != nil {
			t.Fatal(err)
		}
		if err := c.chats.SaveMedia(chat, tc.id, source); err != nil {
			t.Fatal(err)
		}
		result, err := c.mediaOperation(context.Background(), "message_thumb", protocol.MediaArgs{ChatJID: &chat, MessageID: &tc.id})
		if err != nil {
			t.Fatal(err)
		}
		ptr, ok := result.(map[string]any)["png"].(*string)
		if !ok || ptr == nil {
			t.Fatal("no hay miniatura")
		}
		raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(*ptr, "data:image/jpeg;base64,"))
		if err != nil {
			t.Fatal(err)
		}
		cfg, err := jpeg.DecodeConfig(bytes.NewReader(raw))
		if err != nil || cfg.Width != tc.expected {
			t.Fatalf("%s: %+v %v", tc.id, cfg, err)
		}
	}
}
func TestLinkThumbnailRejectsHostileMessageSource(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	chat := directChat().String()
	id := "hostile"
	row := store.Message{ID: id, ChatJID: chat, Kind: "text", Link: &store.LinkPreview{URL: linkURL, HasThumb: true}}
	if err := c.chats.PutMessage(row); err != nil {
		t.Fatal(err)
	}
	if err := c.chats.SaveMedia(chat, id, &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{JPEGThumbnail: []byte("hostil")}}); err != nil {
		t.Fatal(err)
	}
	result, err := c.mediaOperation(context.Background(), "message_thumb", protocol.MediaArgs{ChatJID: &chat, MessageID: &id})
	if err != nil {
		t.Fatal(err)
	}
	ptr, ok := result.(map[string]any)["png"].(*string)
	if !ok || ptr != nil {
		t.Fatal(errors.New("se aceptó miniatura hostil"))
	}
}
