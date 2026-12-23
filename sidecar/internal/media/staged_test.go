package media

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStagedDirIsIgnoredByIndex(t *testing.T) {
	dir := t.TempDir()
	preview := filepath.Join(dir, stagedDir, "one", "preview.png")
	if err := os.MkdirAll(filepath.Dir(preview), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(preview, []byte("fixture"), 0600); err != nil {
		t.Fatal(err)
	}
	cache, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	cache.limit = 8
	if _, _, err := cache.Put("chat", "id", "text/plain", strings.NewReader("12345678")); err != nil {
		t.Fatal(err)
	}
	if used := cache.Usage().UsedBytes; used != 8 {
		t.Fatalf("used = %d", used)
	}
	if _, err := os.Stat(preview); err != nil {
		t.Fatal("staged copy was evicted")
	}
}
