package media

import (
	"bytes"
	"image"
	"image/png"
	"testing"
)

func TestImageDimensions(t *testing.T) {
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 3, 2))); err != nil {
		t.Fatal(err)
	}
	w, h := ImageDimensions(buf.Bytes())
	if w != 3 || h != 2 {
		t.Fatalf("unexpected dimensions %d×%d", w, h)
	}
	if w, h = ImageDimensions([]byte("not-an-image")); w != 0 || h != 0 {
		t.Fatalf("invalid image returned %d×%d", w, h)
	}
	if w, h = ImageDimensions(nil); w != 0 || h != 0 {
		t.Fatalf("empty data returned %d×%d", w, h)
	}
}
