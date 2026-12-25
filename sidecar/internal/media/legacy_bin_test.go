package media

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestTextDocumentExtensions(t *testing.T) {
	for mime, want := range map[string]string{
		"text/markdown":                   ".md",
		"text/csv":                        ".csv",
		"application/json; charset=utf-8": ".json",
		"application/zip":                 ".bin",
	} {
		if got := extension(mime); got != want {
			t.Errorf("extension(%q) = %q, want %q", mime, got, want)
		}
	}
}

func seedLegacy(t *testing.T) (*Cache, string) {
	t.Helper()
	dir := t.TempDir()
	legacy := filepath.Join(dir, key("chat", "id")+".bin")
	if err := os.WriteFile(legacy, []byte("# hola"), 0600); err != nil {
		t.Fatal(err)
	}
	c, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	return c, legacy
}

func TestLegacyBinIsRenamedWhenRequested(t *testing.T) {
	c, legacy := seedLegacy(t)
	path, ok := c.Get("chat", "id", "text/markdown")
	if !ok || path != strings.TrimSuffix(legacy, ".bin")+".md" {
		t.Fatalf("Get = %q, %v", path, ok)
	}
	if _, err := os.Lstat(legacy); !os.IsNotExist(err) {
		t.Fatalf("legacy file still there: %v", err)
	}
	if used := c.Usage().UsedBytes; used != 6 {
		t.Fatalf("used = %d", used)
	}
	if again, ok := c.Get("chat", "id", "text/markdown"); !ok || again != path {
		t.Fatalf("second Get = %q, %v", again, ok)
	}
	if err := c.Remove("chat", "id"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(path); !os.IsNotExist(err) || c.Usage().UsedBytes != 0 {
		t.Fatalf("remove left data: %v", err)
	}
}

func TestRemoveDropsUnrequestedLegacyBin(t *testing.T) {
	c, legacy := seedLegacy(t)
	if err := c.Remove("chat", "id"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(legacy); !os.IsNotExist(err) {
		t.Fatalf("legacy file still there: %v", err)
	}
}

func TestOtherTypesDoNotAdoptLegacyBin(t *testing.T) {
	c, legacy := seedLegacy(t)
	if _, ok := c.Get("chat", "id", "application/pdf"); ok {
		t.Fatal("pdf adopted a .bin")
	}
	if _, err := os.Lstat(legacy); err != nil {
		t.Fatal(err)
	}
}
