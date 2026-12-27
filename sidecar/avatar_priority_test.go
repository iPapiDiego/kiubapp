package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

func TestVisibleAvatarBypassesFifteenHundredRefreshes(t *testing.T) {
	dir := t.TempDir()
	backgroundStarted := make(chan struct{}, 1)
	release := make(chan struct{})
	pool := newAvatarPool(func(jid string) (*string, error) {
		if jid == "bg-0000@s.whatsapp.net" {
			backgroundStarted <- struct{}{}
			<-release
		}
		v := "png:" + jid
		return &v, nil
	}, dir, 4)
	defer func() { close(release); pool.close() }()
	past := time.Now().Add(-25 * time.Hour)
	for i := 0; i < 1500; i++ {
		jid := fmt.Sprintf("bg-%04d@s.whatsapp.net", i)
		path := filepath.Join(dir, avatarMarkerHash(jid)+".png")
		if err := os.WriteFile(path, []byte("old"), 0600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(path, past, past); err != nil {
			t.Fatal(err)
		}
		pool.request(jid, func(*string, error) {})
		if i == 0 {
			<-backgroundStarted
		}
	}
	result := make(chan error, 1)
	pool.request("visible@s.whatsapp.net", func(_ *string, err error) { result <- err })
	select {
	case err := <-result:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(500 * time.Millisecond):
		t.Fatal("visible photo waited for background refreshes")
	}
}

func TestNewestExplicitAvatarIsPrioritized(t *testing.T) {
	started := make(chan string, 4)
	release := make(chan struct{})
	pool := newAvatarPool(func(jid string) (*string, error) {
		started <- jid
		if jid == "busy" {
			<-release
		}
		v := jid
		return &v, nil
	}, t.TempDir(), 2)
	defer pool.close()
	done := make(chan string, 3)
	for _, jid := range []string{"busy", "older", "newer"} {
		jid := jid
		pool.request(jid, func(_ *string, _ error) { done <- jid })
		if jid == "busy" {
			<-started
		}
	}
	close(release)
	<-done
	select {
	case jid := <-started:
		if jid != "newer" {
			t.Fatalf("got %s before newest request", jid)
		}
	case <-time.After(time.Second):
		t.Fatal("no queued request started")
	}
}

func TestMissingAvatarPromotesQueuedRefresh(t *testing.T) {
	dir := t.TempDir()
	started := make(chan string, 4)
	release := make(chan struct{})
	pool := newAvatarPool(func(jid string) (*string, error) {
		started <- jid
		if jid == "background" {
			<-release
		}
		v := jid
		return &v, nil
	}, dir, 4)
	defer func() { close(release); pool.close() }()
	past := time.Now().Add(-25 * time.Hour)
	for _, jid := range []string{"background", "visible"} {
		path := filepath.Join(dir, avatarMarkerHash(jid)+".png")
		if err := os.WriteFile(path, []byte("old"), 0600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(path, past, past); err != nil {
			t.Fatal(err)
		}
		pool.request(jid, func(*string, error) {})
		if jid == "background" {
			<-started
		} else if err := os.Remove(path); err != nil {
			t.Fatal(err)
		}
	}
	done := make(chan error, 1)
	pool.request("visible", func(_ *string, err error) { done <- err })
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(500 * time.Millisecond):
		t.Fatal("missing visible avatar not promoted")
	}
}

func TestInvalidatedRequestDoesNotJoinObsoleteFetch(t *testing.T) {
	firstStarted, release := make(chan struct{}), make(chan struct{})
	var calls atomic.Int32
	pool := newAvatarPool(func(string) (*string, error) {
		if calls.Add(1) == 1 {
			close(firstStarted)
			<-release
		}
		v := "fresh"
		return &v, nil
	}, t.TempDir(), 4)
	defer pool.close()
	pool.request("visible", func(*string, error) {})
	<-firstStarted
	pool.invalidate("visible")
	result := make(chan error, 1)
	pool.request("visible", func(_ *string, err error) { result <- err })
	close(release)
	select {
	case err := <-result:
		if err != nil || calls.Load() != 2 {
			t.Fatalf("did not perform fresh fetch: %d %v", calls.Load(), err)
		}
	case <-time.After(time.Second):
		t.Fatal("fresh fetch stuck")
	}
}

func TestAvatarRespondDoesNotHoldPoolMutex(t *testing.T) {
	dir := t.TempDir()
	jid := "visible"
	path := filepath.Join(dir, avatarMarkerHash(jid)+".png")
	if err := os.WriteFile(path, []byte("old"), 0600); err != nil {
		t.Fatal(err)
	}
	past := time.Now().Add(-25 * time.Hour)
	_ = os.Chtimes(path, past, past)
	pool := newAvatarPool(func(string) (*string, error) { return nil, nil }, dir, 4)
	defer pool.close()
	done := make(chan struct{})
	go pool.request(jid, func(*string, error) { pool.mu.Lock(); pool.mu.Unlock(); close(done) })
	select {
	case <-done:
	case <-time.After(500 * time.Millisecond):
		t.Fatal("response invoked while pool mutex held")
	}
}

// Una tarea encadenada que aún no ha empezado no caduca: descargará lo nuevo
// igual que la petición más reciente y ambas comparten la misma descarga.
func TestQueuedRetrySurvivesRepeatedInvalidation(t *testing.T) {
	started, release := make(chan struct{}), make(chan struct{})
	var calls atomic.Int32
	pool := newAvatarPool(func(string) (*string, error) {
		if calls.Add(1) == 1 {
			close(started)
			<-release
		}
		v := "fresh"
		return &v, nil
	}, t.TempDir(), 4)
	defer pool.close()
	pool.request("visible", func(*string, error) {})
	<-started
	pool.invalidate("visible")
	older := make(chan error, 1)
	pool.request("visible", func(_ *string, err error) { older <- err })
	pool.invalidate("visible")
	newest := make(chan error, 1)
	pool.request("visible", func(_ *string, err error) { newest <- err })
	close(release)
	select {
	case err := <-older:
		if err != nil {
			t.Fatalf("queued retry discarded before starting: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("queued retry stuck")
	}
	select {
	case err := <-newest:
		if err != nil || calls.Load() != 2 {
			t.Fatalf("newest retry failed: %d %v", calls.Load(), err)
		}
	case <-time.After(time.Second):
		t.Fatal("newest retry stuck")
	}
}

func TestVisibleRequestCancelsActiveRefreshWithoutCopy(t *testing.T) {
	dir := t.TempDir()
	jid := "visible"
	path := filepath.Join(dir, avatarMarkerHash(jid)+".png")
	_ = os.WriteFile(path, []byte("old"), 0600)
	past := time.Now().Add(-25 * time.Hour)
	_ = os.Chtimes(path, past, past)
	started := make(chan struct{})
	var calls atomic.Int32
	pool := newAvatarPool(func(string) (*string, error) { t.Error("unexpected uncancellable fetch"); return nil, nil }, dir, 4)
	pool.fetchContext = func(ctx context.Context, _ string) (*string, error) {
		if calls.Add(1) == 1 {
			close(started)
			<-ctx.Done()
			return nil, ctx.Err()
		}
		v := "fresh"
		return &v, nil
	}
	defer pool.close()
	pool.request(jid, func(*string, error) {})
	<-started
	_ = os.Remove(path)
	result := make(chan error, 1)
	pool.request(jid, func(_ *string, err error) { result <- err })
	select {
	case err := <-result:
		if err != nil || calls.Load() != 2 {
			t.Fatalf("new fetch: %d %v", calls.Load(), err)
		}
	case <-time.After(500 * time.Millisecond):
		t.Fatal("visible request waited for refresh")
	}
}

func TestFullRefreshQueueKeepsMostRecent(t *testing.T) {
	gate, started := make(chan struct{}), make(chan struct{})
	pool := newAvatarPool(func(string) (*string, error) { close(started); <-gate; return nil, nil }, t.TempDir(), 4)
	pool.mu.Lock()
	first := "first"
	pool.refresh("active", &first)
	pool.mu.Unlock()
	<-started
	pool.mu.Lock()
	for i := 0; i < maxAvatarRefreshQueue; i++ {
		v := "old"
		pool.refresh(fmt.Sprintf("jid-%04d", i), &v)
	}
	latest := "latest"
	pool.refresh("most-recent", &latest)
	_, hasLatest := pool.pending["most-recent"]
	_, hasOldest := pool.pending["jid-0000"]
	pool.mu.Unlock()
	pool.clear()
	close(gate)
	pool.close()
	if !hasLatest || hasOldest {
		t.Fatal("full refresh queue did not retain the most recent request")
	}
}
