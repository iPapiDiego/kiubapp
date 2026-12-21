package store

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestWALReadersAndLogoutCleanup(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err = s.Update("100@s.whatsapp.net", func(c *Chat) { c.Last = &Last{Timestamp: 1, Preview: "synthetic"} }); err != nil {
		t.Fatal(err)
	}
	for _, suffix := range []string{"-wal", "-shm"} {
		info, err := os.Stat(filepath.Join(dir, "chats.db"+suffix))
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode().Perm() != 0600 {
			t.Fatalf("%s permissions %o", suffix, info.Mode().Perm())
		}
	}
	s.mu.Lock()
	done := make(chan error, 1)
	go func() { _, err := s.List(Query{Filter: "all", Limit: 50}); done <- err }()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		s.mu.Unlock()
		t.Fatal("local read blocked by writer mutex")
	}
	s.mu.Unlock()
	if err = s.Clear(); err != nil {
		t.Fatal(err)
	}
	for _, suffix := range []string{"-wal", "-shm"} {
		if _, err = os.Stat(filepath.Join(dir, "chats.db"+suffix)); !os.IsNotExist(err) {
			t.Fatalf("%s remains after cleanup: %v", suffix, err)
		}
	}
	page, err := s.List(Query{Filter: "all", Limit: 50})
	if err != nil || len(page.Chats) != 0 {
		t.Fatalf("after cleanup: %v, %v", page, err)
	}
}
