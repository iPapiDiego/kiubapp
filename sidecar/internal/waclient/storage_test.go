package waclient

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"whatsapp-app/sidecar/internal/media"
)

func TestDirectoryBytesSkipsCacheAndSymlinks(t *testing.T) {
	root := t.TempDir()
	cache := filepath.Join(root, "media-cache")
	if err := os.MkdirAll(cache, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "session.db"), make([]byte, 40), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(cache, "cached.bin"), make([]byte, 100), 0600); err != nil {
		t.Fatal(err)
	}
	outside := t.TempDir()
	link := filepath.Join(root, "link")
	if err := os.Symlink(outside, link); err != nil {
		t.Fatal(err)
	}
	if got := directoryBytes(root, cache); got != 40 {
		t.Fatalf("directoryBytes = %d, want 40", got)
	}
}

func TestStorageUsageSerializesFlatSnakeCase(t *testing.T) {
	data, err := json.Marshal(StorageUsage{
		Usage: media.Usage{
			UsedBytes:  600,
			LimitBytes: 1000,
		},
		ChatsSessionBytes: 80,
	})
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]any
	if err := json.Unmarshal(data, &fields); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{
		"used_bytes", "limit_bytes", "photos_bytes", "videos_bytes",
		"audios_bytes", "documents_bytes", "others_bytes", "chats_session_bytes",
	} {
		if _, ok := fields[key]; !ok {
			t.Fatalf("missing JSON field %q in %s", key, data)
		}
	}
}
