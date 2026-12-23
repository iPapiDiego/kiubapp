package waclient

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"testing"

	"go.mau.fi/whatsmeow/types"
)

func TestAvatarURLOnlyAllowsWhatsAppServers(t *testing.T) {
	for _, raw := range []string{
		"https://pps.whatsapp.net/v/t61/a.jpg",
		"https://mmg.whatsapp.net/v/abc",
		"https://whatsapp.net/x",
	} {
		if _, ok := validAvatarURL(raw); !ok {
			t.Fatalf("rejected %s", raw)
		}
	}
	for _, raw := range []string{
		"http://pps.whatsapp.net/v/a.jpg",
		"https://evil.example/a.jpg",
		"https://whatsapp.net.evil.example/a.jpg",
		"https://evilwhatsapp.net/a.jpg",
		"https://user@pps.whatsapp.net/a.jpg",
		"file:///etc/passwd",
		"",
	} {
		if _, ok := validAvatarURL(raw); ok {
			t.Fatalf("accepted %s", raw)
		}
	}
}

func TestReadAvatarBodyEnforcesLimit(t *testing.T) {
	if _, err := readAvatarBody(bytes.NewReader(make([]byte, maxAvatarBytes+1))); err == nil {
		t.Fatal("accepted oversized avatar")
	}
	data := bytes.Repeat([]byte{1}, maxAvatarBytes)
	if got, err := readAvatarBody(bytes.NewReader(data)); err != nil || len(got) != maxAvatarBytes {
		t.Fatalf("limit boundary: %d, %v", len(got), err)
	}
}

func TestNewsletterPictureFallsBackToPreview(t *testing.T) {
	meta := &types.NewsletterMetadata{}
	meta.ThreadMeta.Preview.URL = "https://mmg.whatsapp.net/preview"
	if got := newsletterPictureURL(meta); got != meta.ThreadMeta.Preview.URL {
		t.Fatalf("preview = %q", got)
	}
	meta.ThreadMeta.Picture = &types.ProfilePictureInfo{URL: "https://mmg.whatsapp.net/picture"}
	if got := newsletterPictureURL(meta); got != meta.ThreadMeta.Picture.URL {
		t.Fatalf("picture = %q", got)
	}
	if got := newsletterPictureURL(nil); got != "" {
		t.Fatalf("nil meta = %q", got)
	}
}

func TestEncodeAvatarPNGDownscales(t *testing.T) {
	src := image.NewRGBA(image.Rect(0, 0, 256, 128))
	for y := 0; y < 128; y++ {
		for x := 0; x < 256; x++ {
			src.Set(x, y, color.RGBA{R: 255, A: 255})
		}
	}
	var raw bytes.Buffer
	if err := png.Encode(&raw, src); err != nil {
		t.Fatal(err)
	}
	out, err := encodeAvatarPNG(raw.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(out))
	if err != nil || cfg.Width != 128 || cfg.Height != 64 {
		t.Fatalf("encoded = %dx%d, %v", cfg.Width, cfg.Height, err)
	}
}
