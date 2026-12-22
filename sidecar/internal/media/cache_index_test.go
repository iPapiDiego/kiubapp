package media

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func testCache(t *testing.T, limit int64) *Cache {
	t.Helper()
	c, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	c.limit = limit
	c.minFree = 0
	return c
}

func TestTenGiBDefaultLimit(t *testing.T) {
	if MaxBytes != 10*1024*1024*1024 {
		t.Fatalf("MaxBytes = %d", MaxBytes)
	}
	if MaxItemBytes != 100*1024*1024 {
		t.Fatalf("MaxItemBytes = %d", MaxItemBytes)
	}
	c, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if got := c.Usage().LimitBytes; got != MaxBytes {
		t.Fatalf("usage limit = %d", got)
	}
}

func TestUsageBreakdownByType(t *testing.T) {
	c := testCache(t, 1000)
	items := []struct {
		id   string
		mime string
		size int
	}{
		{"p1", "image/jpeg", 100},
		{"p2", "image/png", 60},
		{"v1", "video/mp4", 200},
		{"a1", "audio/ogg", 120},
		{"d1", "application/pdf", 80},
		{"d2", "text/plain", 20},
		{"s1", "image/webp", 30},
		{"o1", "application/octet-stream", 15},
	}
	for _, it := range items {
		if _, _, err := c.Put("chat", it.id, it.mime, bytes.NewReader(bytes.Repeat([]byte("x"), it.size))); err != nil {
			t.Fatal(err)
		}
	}
	got := c.Usage()
	if got.UsedBytes != 625 || got.PhotosBytes != 160 || got.VideosBytes != 200 ||
		got.AudiosBytes != 120 || got.DocumentsBytes != 100 || got.OthersBytes != 45 {
		t.Fatalf("usage breakdown = %+v", got)
	}
	if got.LimitBytes != 1000 {
		t.Fatalf("limit = %d", got.LimitBytes)
	}
	if sum := got.PhotosBytes + got.VideosBytes + got.AudiosBytes + got.DocumentsBytes + got.OthersBytes; sum != got.UsedBytes {
		t.Fatalf("breakdown sum %d != used %d", sum, got.UsedBytes)
	}
}

func TestEvictionByAgeUsesIndex(t *testing.T) {
	c := testCache(t, 25)
	p1, _, err := c.Put("chat", "one", "image/jpeg", bytes.NewReader(bytes.Repeat([]byte("a"), 10)))
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(2 * time.Millisecond)
	p2, _, err := c.Put("chat", "two", "video/mp4", bytes.NewReader(bytes.Repeat([]byte("b"), 10)))
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := c.Get("chat", "one", "image/jpeg"); !ok {
		t.Fatal("recently used entry missing")
	}
	time.Sleep(2 * time.Millisecond)
	if _, _, err = c.Put("chat", "three", "audio/ogg", bytes.NewReader(bytes.Repeat([]byte("c"), 10))); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(p1); err != nil {
		t.Fatal("recently used entry evicted")
	}
	if _, err = os.Stat(p2); !os.IsNotExist(err) {
		t.Fatal("oldest entry retained")
	}
	got := c.Usage()
	if got.UsedBytes != 20 || got.PhotosBytes != 10 || got.AudiosBytes != 10 {
		t.Fatalf("usage after eviction = %+v", got)
	}
}

func TestIndexRebuiltAfterRestart(t *testing.T) {
	dir := t.TempDir()
	c, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	c.minFree = 0
	c.limit = 100
	oldPath, _, err := c.Put("chat", "old", "image/png", bytes.NewReader(bytes.Repeat([]byte("o"), 10)))
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(2 * time.Millisecond)
	newPath, _, err := c.Put("chat", "new", "video/mp4", bytes.NewReader(bytes.Repeat([]byte("n"), 10)))
	if err != nil {
		t.Fatal(err)
	}
	oldTime := time.Now().Add(-time.Hour)
	newTime := time.Now()
	if err := os.Chtimes(oldPath, oldTime, oldTime); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(newPath, newTime, newTime); err != nil {
		t.Fatal(err)
	}
	reopened, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	reopened.minFree = 0
	got := reopened.Usage()
	if got.UsedBytes != 20 || got.PhotosBytes != 10 || got.VideosBytes != 10 || got.LimitBytes != MaxBytes {
		t.Fatalf("usage after reopen = %+v", got)
	}
	reopened.limit = 25
	if _, _, err := reopened.Put("chat", "third", "audio/ogg", bytes.NewReader(bytes.Repeat([]byte("t"), 10))); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(oldPath); !os.IsNotExist(err) {
		t.Fatal("reopened index did not evict oldest")
	}
	if _, err := os.Stat(newPath); err != nil {
		t.Fatal("reopened index evicted newest")
	}
}

func TestExternallyDeletedFileHealsIndex(t *testing.T) {
	c := testCache(t, 25)
	gonePath, _, err := c.Put("chat", "gone", "image/jpeg", bytes.NewReader(bytes.Repeat([]byte("g"), 10)))
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := c.Put("chat", "kept", "image/png", bytes.NewReader(bytes.Repeat([]byte("k"), 10))); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(gonePath); err != nil {
		t.Fatal(err)
	}
	if got := c.Usage(); got.UsedBytes != 10 || got.PhotosBytes != 10 {
		t.Fatalf("usage with externally deleted file = %+v", got)
	}
	if _, ok := c.Get("chat", "gone", "image/jpeg"); ok {
		t.Fatal("externally deleted file reported as cache hit")
	}
	if _, _, err := c.Put("chat", "third", "image/jpeg", bytes.NewReader(bytes.Repeat([]byte("3"), 10))); err != nil {
		t.Fatal(err)
	}
	if got := c.Usage(); got.UsedBytes != 20 {
		t.Fatalf("usage after healing = %+v", got)
	}
}

func TestLowDiskSpaceAllowsSavingWith900MBFreeAndEmptyCache(t *testing.T) {
	c, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	c.freeSpace = func(string) (int64, error) { return 900 * 1024 * 1024, nil }
	if _, _, err := c.Put("chat", "ok", "image/jpeg", bytes.NewReader([]byte("data"))); err != nil {
		t.Fatalf("cache empty with 900 MB free should save: %v", err)
	}
	if got := c.Usage(); got.UsedBytes != 4 {
		t.Fatalf("usage = %+v", got)
	}
}

func TestLowDiskSpaceRejectsWith100MBFree(t *testing.T) {
	c, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	c.freeSpace = func(string) (int64, error) { return 100 * 1024 * 1024, nil }
	_, _, err = c.Put("chat", "fail", "image/jpeg", bytes.NewReader([]byte("data")))
	if !errors.Is(err, ErrLowDiskSpace) {
		t.Fatalf("expected ErrLowDiskSpace, got %v", err)
	}
	entries, err := os.ReadDir(c.dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("failed put left %d entries", len(entries))
	}
}

func TestLowDiskSpaceDoesNotEmptyCacheWhenFreeStatDoesNotUpdate(t *testing.T) {
	dir := t.TempDir()
	const oldSize = 20 * 1024 * 1024
	for _, name := range []string{"a.jpg", "b.jpg", "c.jpg", "d.jpg"} {
		f, err := os.Create(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		if err := f.Truncate(oldSize); err != nil {
			f.Close()
			t.Fatal(err)
		}
		if err := f.Chmod(0600); err != nil {
			f.Close()
			t.Fatal(err)
		}
		if err := f.Close(); err != nil {
			t.Fatal(err)
		}
	}
	c, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	c.minFree = 100 * 1024 * 1024
	c.diskCushion = 20 * 1024 * 1024
	// El disco simula 80 MB libres siempre, aunque se borre (APFS diferido).
	c.freeSpace = func(string) (int64, error) { return 80 * 1024 * 1024, nil }
	if _, _, err := c.Put("chat", "new", "image/jpeg", bytes.NewReader([]byte("data"))); err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(c.dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 4 {
		t.Fatalf("expected 4 entries (3 old + new), got %d", len(entries))
	}
	wantUsed := int64(3*oldSize + 4)
	if got := c.Usage(); got.UsedBytes != wantUsed {
		t.Fatalf("usage = %d, want %d", got.UsedBytes, wantUsed)
	}
}

func TestClearDuringDownloadLeavesNoPartialFiles(t *testing.T) {
	c := testCache(t, 1024)
	started, release := make(chan struct{}), make(chan struct{})
	done := make(chan error, 1)
	go func() {
		_, _, err := c.Download("chat", "id", "image/png", 4, func(f *LimitedFile) error {
			close(started)
			<-release
			_, e := f.Write([]byte("data"))
			return e
		}, nil)
		done <- err
	}()
	<-started
	if err := c.Clear(); err != nil {
		t.Fatal(err)
	}
	close(release)
	if err := <-done; !errors.Is(err, errCacheCleared) {
		t.Fatalf("download after clear returned %v", err)
	}
	entries, err := os.ReadDir(c.dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("clear during download left %d files", len(entries))
	}
	if got := c.Usage(); got.UsedBytes != 0 {
		t.Fatalf("usage after clear during download = %+v", got)
	}
}

func TestDirectoryRemovedDuringDownloadRecovers(t *testing.T) {
	c := testCache(t, 1024)
	if _, _, err := c.Put("chat", "old", "image/jpeg", bytes.NewReader(bytes.Repeat([]byte("o"), 10))); err != nil {
		t.Fatal(err)
	}
	started, release := make(chan struct{}), make(chan struct{})
	done := make(chan error, 1)
	go func() {
		_, _, err := c.Download("chat", "live", "image/png", 4, func(f *LimitedFile) error {
			close(started)
			<-release
			_, e := f.Write([]byte("data"))
			return e
		}, nil)
		done <- err
	}()
	<-started
	// Simula clear_disk_cache de Rust borrando la carpeta con el sidecar vivo.
	if err := os.RemoveAll(c.dir); err != nil {
		t.Fatal(err)
	}
	close(release)
	firstErr := <-done
	afterFirst := c.Usage()
	if firstErr == nil && afterFirst.UsedBytes != 4 {
		t.Fatalf("usage after recovered download = %+v", afterFirst)
	}
	if firstErr != nil && afterFirst.UsedBytes != 0 {
		t.Fatalf("false usage after external removal = %+v", afterFirst)
	}
	c.mu.Lock()
	reserved, pending := c.reserved, len(c.downloads)
	c.mu.Unlock()
	if reserved != 0 {
		t.Fatalf("stuck reserve: %d", reserved)
	}
	if pending != 0 {
		t.Fatalf("stuck pending downloads: %d", pending)
	}
	path, n, err := c.Download("chat", "next", "image/jpeg", 4, func(f *LimitedFile) error {
		_, e := f.Write([]byte("next"))
		return e
	}, nil)
	if err != nil {
		t.Fatalf("next download after external removal failed: %v", err)
	}
	if n != 4 {
		t.Fatalf("next download size = %d", n)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("next downloaded file missing: %v", err)
	}
	if got := c.Usage(); got.UsedBytes != afterFirst.UsedBytes+4 {
		t.Fatalf("usage after next download = %+v", got)
	}
	entries, err := os.ReadDir(c.dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if len(entry.Name()) > 10 && entry.Name()[:10] == ".incoming-" {
			t.Fatalf("partial temp file left: %q", entry.Name())
		}
	}
}

func TestConcurrentPutGetUsage(t *testing.T) {
	c := testCache(t, 1<<30)
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(n int) {
			defer wg.Done()
			for j := 0; j < 20; j++ {
				id := string(rune('a'+n)) + string(rune('a'+j%26))
				if _, _, err := c.Put("chat", id, "image/jpeg", bytes.NewReader(bytes.Repeat([]byte("x"), 32))); err != nil {
					t.Errorf("put: %v", err)
					return
				}
				c.Get("chat", id, "image/jpeg")
				c.Usage()
			}
		}(i)
	}
	wg.Wait()
	if got := c.Usage(); got.UsedBytes > c.limit {
		t.Fatalf("usage exceeded limit: %+v", got)
	}
}
