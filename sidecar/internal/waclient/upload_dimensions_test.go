package waclient

import (
	"bytes"
	"image"
	"image/png"
	"testing"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
)

func TestApplyUploadImageDimensions(t *testing.T) {
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 7, 5))); err != nil {
		t.Fatal(err)
	}
	body := buildMediaMessage("image", "image/png", "foto.png", nil, whatsmeow.UploadResponse{})
	w, h := applyUploadImageDimensions(body, buf.Bytes())
	if w != 7 || h != 5 || body.ImageMessage.GetWidth() != 7 || body.ImageMessage.GetHeight() != 5 {
		t.Fatalf("uploaded image dimensions = %d×%d / %d×%d", w, h, body.ImageMessage.GetWidth(), body.ImageMessage.GetHeight())
	}
	video := buildMediaMessage("video", "video/mp4", "clip.mp4", nil, whatsmeow.UploadResponse{})
	if vw, vh := applyUploadImageDimensions(video, buf.Bytes()); vw != 0 || vh != 0 {
		t.Fatalf("video should not take image dimensions: %d×%d", vw, vh)
	}
	invalid := buildMediaMessage("image", "image/png", "roto.png", nil, whatsmeow.UploadResponse{})
	if w, h = applyUploadImageDimensions(invalid, []byte("bad")); w != 0 || h != 0 || invalid.ImageMessage.Width != nil || invalid.ImageMessage.Height != nil {
		t.Fatalf("invalid image got dimensions: %d×%d", w, h)
	}
	var nilBody *waE2E.Message
	if w, h = applyUploadImageDimensions(nilBody, buf.Bytes()); w != 0 || h != 0 {
		t.Fatalf("nil body got dimensions: %d×%d", w, h)
	}
}
