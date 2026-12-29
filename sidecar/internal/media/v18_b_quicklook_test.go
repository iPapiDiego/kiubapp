package media

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// La caché de QuickLook comparte wa-media, cuenta en Usage y se borra con Remove.
func TestQuickLookThumbnailIsCountedAndRemovedWithMessage(t *testing.T) {
	c := testCache(t, 100)
	if _, _, err := c.Put("chat", "msg", "application/pdf", bytes.NewReader(bytes.Repeat([]byte("p"), 40))); err != nil {
		t.Fatal(err)
	}
	thumbPath := c.path(QuickLookSpace+"chat", "msg", "image/png")
	if err := os.WriteFile(thumbPath, bytes.Repeat([]byte("q"), 30), 0600); err != nil {
		t.Fatal(err)
	}
	got := c.Usage()
	if got.UsedBytes != 70 || got.PhotosBytes != 30 || got.DocumentsBytes != 40 {
		t.Fatalf("usage=%+v", got)
	}
	if err := c.Remove("chat", "msg"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(thumbPath); !os.IsNotExist(err) {
		t.Fatal("Remove no borró la miniatura de QuickLook")
	}
	if used := c.Usage().UsedBytes; used != 0 {
		t.Fatalf("usage tras Remove=%d", used)
	}
}

// Un archivo externo en wa-media cuenta para el límite y se expulsa como el más antiguo.
func TestExternalQuickLookThumbnailCountsTowardLimit(t *testing.T) {
	c := testCache(t, 20)
	external := c.path(QuickLookSpace+"chat", "viejo", "image/png")
	if err := os.WriteFile(external, bytes.Repeat([]byte("q"), 12), 0600); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-time.Hour)
	if err := os.Chtimes(external, old, old); err != nil {
		t.Fatal(err)
	}
	if _, _, err := c.Put("chat", "nuevo", "application/pdf", bytes.NewReader(bytes.Repeat([]byte("p"), 10))); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(external); !os.IsNotExist(err) {
		t.Fatal("la miniatura externa no se tuvo en cuenta para el límite")
	}
	if got := c.Usage(); got.UsedBytes != 10 || got.PhotosBytes != 0 {
		t.Fatalf("usage=%+v", got)
	}
}

func TestQuickLookSpaceIsSeparateFromOriginal(t *testing.T) {
	if key("chat", "id") == key(QuickLookSpace+"chat", "id") {
		t.Fatal("la clave de QuickLook choca con la del original")
	}
	if filepath.Ext(extension("image/png")) != ".png" {
		t.Fatal("extensión inesperada")
	}
}
