package media

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/jpeg"
	"os"
	"path/filepath"
	"testing"
)

func jpegFile(t *testing.T, w, h, orientation int) string {
	t.Helper()
	var b bytes.Buffer
	if err := jpeg.Encode(&b, image.NewGray(image.Rect(0, 0, w, h)), nil); err != nil {
		t.Fatal(err)
	}
	data := b.Bytes()
	if orientation > 0 {
		tiff := []byte{'M', 'M', 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, byte(orientation), 0, 0, 0, 0, 0, 0}
		app1 := append([]byte("Exif\x00\x00"), tiff...)
		head := binary.BigEndian.AppendUint16([]byte{0xff, 0xd8, 0xff, 0xe1}, uint16(len(app1)+2))
		data = append(append(head, app1...), data[2:]...)
	}
	path := filepath.Join(t.TempDir(), "in.jpg")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestPreviewIsBoundedPrivateAndCached(t *testing.T) {
	c, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	path, ok := c.Preview("chat", "id", jpegFile(t, 1600, 1200, 6))
	if !ok {
		t.Fatal("expected a preview")
	}
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0600 || filepath.Dir(path) != c.Dir() {
		t.Fatalf("preview outside the private cache: %v", err)
	}
	data, _ := os.ReadFile(path)
	if w, h := ImageDimensions(data); w != 600 || h != 800 {
		t.Fatalf("orientation not applied: %dx%d", w, h)
	}
	if c.Usage().PhotosBytes != info.Size() {
		t.Fatal("preview must count against the cache limit")
	}
	if again, ok := c.Preview("chat", "id", "/nonexistent"); !ok || again != path {
		t.Fatal("preview must be generated once")
	}
}

func TestPreviewKeepsOriginalWhenNotWorthOrInvalid(t *testing.T) {
	c, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	broken := filepath.Join(t.TempDir(), "broken.jpg")
	_ = os.WriteFile(broken, []byte{0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff}, 0600)
	for name, source := range map[string]string{"small": jpegFile(t, 640, 480, 0), "broken": broken, "huge": jpegFile(t, 20001, 2, 0)} {
		if _, ok := c.Preview("chat", name, source); ok {
			t.Fatalf("%s must use the original", name)
		}
	}
}

func TestPreviewSizeKeepsPanoramasSharp(t *testing.T) {
	if w, h, ok := previewSize(4032, 3024); !ok || w != 800 || h != 600 {
		t.Fatalf("photo: %dx%d %v", w, h, ok)
	}
	if w, h, ok := previewSize(8000, 1000); !ok || h != 300 || w != 2400 {
		t.Fatalf("panorama: %dx%d %v", w, h, ok)
	}
}
