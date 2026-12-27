package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestPrivacyClearNeverRejectsUnlockedRequests(t *testing.T) {
	started, release := make(chan struct{}), make(chan struct{})
	pool := newAvatarPool(func(string) (*string, error) { close(started); <-release; v := "png"; return &v, nil }, t.TempDir(), 4)
	defer pool.close()
	result := make(chan error, 1)
	pool.request("visible@s.whatsapp.net", func(_ *string, err error) { result <- err })
	<-started
	// A delayed or repeated lock notification must not poison an active request.
	pool.clearVolatile()
	pool.clearVolatile()
	close(release)
	select {
	case err := <-result:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("clear blocked a request")
	}
}

func TestLostOrRepeatedClearAndRestartNeverSuspendPhotos(t *testing.T) {
	for _, mode := range []string{"lost", "repeated", "restart"} {
		t.Run(mode, func(t *testing.T) {
			makePool := func() *avatarPool {
				return newAvatarPool(func(jid string) (*string, error) { return &jid, nil }, t.TempDir(), 4)
			}
			pool := makePool()
			if mode == "repeated" {
				pool.clearVolatile()
				pool.clearVolatile()
			}
			if mode == "restart" {
				pool.clearVolatile()
				pool.close()
				pool = makePool()
			}
			defer pool.close()
			done := make(chan error, 1)
			pool.request("visible", func(_ *string, err error) { done <- err })
			select {
			case err := <-done:
				if err != nil {
					t.Fatal(err)
				}
			case <-time.After(time.Second):
				t.Fatal("photo request suspended")
			}
		})
	}
}

func TestBackgroundInFlightDoesNotRepopulateMemoryAfterClear(t *testing.T) {
	dir := t.TempDir()
	jid := "visible"
	path := filepath.Join(dir, avatarMarkerHash(jid)+".png")
	_ = os.WriteFile(path, []byte("old"), 0600)
	past := time.Now().Add(-25 * time.Hour)
	_ = os.Chtimes(path, past, past)
	started, release, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
	pool := newAvatarPool(func(string) (*string, error) { close(started); <-release; v := "new"; return &v, nil }, dir, 4)
	defer pool.close()
	pool.request(jid, func(*string, error) {})
	<-started
	pool.mu.Lock()
	pool.pending[jid].waiters = append(pool.pending[jid].waiters, func(*string, error) { close(done) })
	pool.mu.Unlock()
	pool.clearVolatile()
	close(release)
	<-done
	pool.mu.Lock()
	pending := len(pool.pending)
	queued := len(pool.refreshQueue)
	pool.mu.Unlock()
	if pending != 0 || queued != 0 {
		t.Fatalf("old work repopulated memory: pending=%d queued=%d", pending, queued)
	}
}
