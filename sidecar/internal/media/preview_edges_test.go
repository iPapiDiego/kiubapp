package media

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/jpeg"
	"os"
	"path/filepath"
	"sync"
	"testing"
)

func openCache(t *testing.T) *Cache {
	t.Helper()
	c, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestPreviewKeyCannotBeTakenByAnotherMessageID(t *testing.T) {
	c := openCache(t)
	for _, id := range []string{"id\x00preview", "preview\x00id"} {
		if _, _, err := c.Put("chat", id, "image/jpeg", bytes.NewReader([]byte("ajena"))); err != nil {
			t.Fatal(err)
		}
	}
	path, ok := c.Preview("chat", "id", jpegFile(t, 1600, 1200, 0))
	if !ok {
		t.Fatal("expected a preview")
	}
	if data, _ := os.ReadFile(path); string(data) == "ajena" {
		t.Fatal("another message replaced the preview")
	}
}

func TestPreviewOfHalfWrittenFileUsesTheOriginal(t *testing.T) {
	c := openCache(t)
	full, err := os.ReadFile(jpegFile(t, 1600, 1200, 0))
	if err != nil {
		t.Fatal(err)
	}
	for _, size := range []int{0, 2, 40, len(full) / 2} {
		source := filepath.Join(t.TempDir(), "partial.jpg")
		if err := os.WriteFile(source, full[:size], 0600); err != nil {
			t.Fatal(err)
		}
		if _, ok := c.Preview("chat", "partial", source); ok {
			t.Fatalf("%d bytes must use the original", size)
		}
	}
	if c.Usage().UsedBytes != 0 {
		t.Fatal("nothing may be cached")
	}
}

func TestConcurrentPreviewsOfTheSamePhotoShareOneFile(t *testing.T) {
	c := openCache(t)
	source := jpegFile(t, 1600, 1200, 0)
	paths := make([]string, 20)
	var wg sync.WaitGroup
	for i := range paths {
		wg.Add(1)
		go func() {
			defer wg.Done()
			paths[i], _ = c.Preview("chat", "id", source)
		}()
	}
	wg.Wait()
	for _, p := range paths {
		if p == "" || p != paths[0] {
			t.Fatalf("unexpected path %q", p)
		}
	}
	entries, err := os.ReadDir(c.Dir())
	if err != nil || len(entries) != 1 {
		t.Fatalf("%d files, %v", len(entries), err)
	}
}

func TestPreviewAfterClearOrEviction(t *testing.T) {
	c := openCache(t)
	source := jpegFile(t, 1600, 1200, 0)
	path, ok := c.Preview("chat", "id", source)
	if !ok {
		t.Fatal("expected a preview")
	}
	// Expulsada o borrada a mano: se vuelve a generar.
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if _, ok := c.Preview("chat", "id", source); !ok {
		t.Fatal("expected a new preview")
	}
	if err := c.Clear(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("clearing the cache must remove the preview")
	}
	if _, ok := c.Preview("chat", "id", filepath.Join(c.Dir(), "gone.jpg")); ok || c.Usage().UsedBytes != 0 {
		t.Fatal("a deleted original must not bring back its preview")
	}
}

func TestPreviewCopiesOnlyRGBProfiles(t *testing.T) {
	var out bytes.Buffer
	if err := jpeg.Encode(&out, image.NewGray(image.Rect(0, 0, 8, 8)), nil); err != nil {
		t.Fatal(err)
	}
	for space, kept := range map[string]bool{"RGB ": true, "CMYK": false, "GRAY": false} {
		profile := make([]byte, 128)
		copy(profile[16:], space)
		body := append([]byte("ICC_PROFILE\x00\x01\x01"), profile...)
		source := binary.BigEndian.AppendUint16([]byte{0xff, 0xd8, 0xff, 0xe2}, uint16(len(body)+2))
		source = append(source, body...)
		got := bytes.Contains(withICC(out.Bytes(), source), []byte("ICC_PROFILE"))
		if got != kept {
			t.Fatalf("%s profile kept=%v", space, got)
		}
	}
}
