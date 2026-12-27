package main

import (
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestStaleAvatarReturnsBeforeRefreshAndOnlyEmitsOnChange(t *testing.T) {
	dir := t.TempDir()
	jid := "12345678@s.whatsapp.net"
	path := filepath.Join(dir, avatarMarkerHash(jid)+".png")
	old := []byte("old-png")
	if err := os.WriteFile(path, old, 0600); err != nil {
		t.Fatal(err)
	}
	past := time.Now().Add(-25 * time.Hour)
	if err := os.Chtimes(path, past, past); err != nil {
		t.Fatal(err)
	}
	gate := make(chan struct{})
	changes := make(chan string, 1)
	pool := newAvatarPool(func(string) (*string, error) {
		<-gate
		v := "data:image/png;base64," + base64.StdEncoding.EncodeToString([]byte("new-png"))
		if err := os.WriteFile(path, []byte("new-png"), 0600); err != nil {
			return nil, err
		}
		return &v, nil
	}, dir, 1)
	pool.changed = func(id string) { changes <- id }
	defer pool.close()
	response := make(chan *string, 1)
	pool.request(jid, func(png *string, err error) {
		if err != nil {
			t.Error(err)
		}
		response <- png
	})
	select {
	case got := <-response:
		if got == nil || !strings.HasSuffix(*got, base64.StdEncoding.EncodeToString(old)) {
			t.Fatal("stale avatar not returned")
		}
	case <-time.After(time.Second):
		t.Fatal("stale response waited for network")
	}
	close(gate)
	select {
	case got := <-changes:
		if got != jid {
			t.Fatal("wrong jid")
		}
	case <-time.After(time.Second):
		t.Fatal("changed avatar not reported")
	}
}

func TestAvatarInvalidationRemovesStoredPicturesAndMarkers(t *testing.T) {
	dir := t.TempDir()
	jid := "12345678@s.whatsapp.net"
	hash := avatarMarkerHash(jid)
	for _, suffix := range []string{".png", "-full.png", ".absent", ".error"} {
		if err := os.WriteFile(filepath.Join(dir, hash+suffix), []byte("x"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	pool := newAvatarPool(func(string) (*string, error) { return nil, nil }, dir, 1)
	defer pool.close()
	pool.invalidate(jid)
	for _, suffix := range []string{".png", "-full.png", ".absent", ".error"} {
		if _, err := os.Stat(filepath.Join(dir, hash+suffix)); !os.IsNotExist(err) {
			t.Fatal("avatar file survived invalidation")
		}
	}
}

func TestInvalidationDuringRefreshDiscardsLateAvatar(t *testing.T) {
	dir := t.TempDir()
	jid := "12345678@s.whatsapp.net"
	path := filepath.Join(dir, avatarMarkerHash(jid)+".png")
	if err := os.WriteFile(path, []byte("old"), 0600); err != nil {
		t.Fatal(err)
	}
	past := time.Now().Add(-25 * time.Hour)
	if err := os.Chtimes(path, past, past); err != nil {
		t.Fatal(err)
	}
	started, gate, finished := make(chan struct{}), make(chan struct{}), make(chan struct{})
	pool := newAvatarPool(func(string) (*string, error) {
		close(started)
		<-gate
		_ = os.WriteFile(path, []byte("obsolete"), 0600)
		value := "obsolete"
		close(finished)
		return &value, nil
	}, dir, 1)
	pool.request(jid, func(*string, error) {})
	<-started
	pool.invalidate(jid)
	close(gate)
	<-finished
	pool.close()
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("late refresh restored invalidated file")
	}
}

func TestUnchangedStaleAvatarDoesNotEmit(t *testing.T) {
	dir := t.TempDir()
	jid := "12345678@s.whatsapp.net"
	path := filepath.Join(dir, avatarMarkerHash(jid)+".png")
	data := []byte("same")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	past := time.Now().Add(-25 * time.Hour)
	if err := os.Chtimes(path, past, past); err != nil {
		t.Fatal(err)
	}
	changed := make(chan string, 1)
	started, release, finished := make(chan struct{}), make(chan struct{}), make(chan struct{})
	pool := newAvatarPool(func(string) (*string, error) {
		close(started)
		<-release
		v := "data:image/png;base64," + base64.StdEncoding.EncodeToString(data)
		return &v, nil
	}, dir, 1)
	pool.changed = func(id string) { changed <- id }
	pool.request(jid, func(*string, error) {})
	<-started
	pool.mu.Lock()
	pool.pending[jid].waiters = append(pool.pending[jid].waiters, func(*string, error) { close(finished) })
	pool.mu.Unlock()
	close(release)
	<-finished
	pool.close()
	select {
	case <-changed:
		t.Fatal("unchanged avatar emitted change")
	default:
	}
}

func TestClearingAvatarQueueCancelsQueuedAndInFlightRefreshes(t *testing.T) {
	dir := t.TempDir()
	gate := make(chan struct{})
	started := make(chan struct{})
	var calls int
	pool := newAvatarPool(func(string) (*string, error) {
		calls++
		if calls == 1 {
			close(started)
			<-gate
		}
		v := "new"
		return &v, nil
	}, dir, 1)
	for _, jid := range []string{"1@s.whatsapp.net", "2@s.whatsapp.net"} {
		path := filepath.Join(dir, avatarMarkerHash(jid)+".png")
		_ = os.WriteFile(path, []byte("old"), 0600)
		past := time.Now().Add(-25 * time.Hour)
		_ = os.Chtimes(path, past, past)
		pool.request(jid, func(*string, error) {})
	}
	<-started
	pool.clear()
	close(gate)
	pool.close()
	if calls != 1 {
		t.Fatalf("queued refresh survived clear: %d calls", calls)
	}
}

func TestAvatarPoolClearAllowsRefresh(t *testing.T) {
	pool := newAvatarPool(func(jid string) (*string, error) { return &jid, nil }, t.TempDir(), 4)
	defer pool.close()
	pool.clearVolatile()
	result := make(chan error, 1)
	pool.request("visible", func(_ *string, err error) { result <- err })
	if err := <-result; err != nil {
		t.Fatal(err)
	}
}

func TestAvatarPoolBlocksRequestsDuringAccountChange(t *testing.T) {
	pool := newAvatarPool(func(string) (*string, error) { t.Error("network during account change"); return nil, nil }, t.TempDir(), 1)
	defer pool.close()
	pool.blockAccount()
	result := make(chan error, 1)
	pool.request("12345678@s.whatsapp.net", func(_ *string, err error) { result <- err })
	if <-result == nil {
		t.Fatal("account change allowed request")
	}
}

func TestStaleRefreshQueuesFifteenHundredWithoutFlooding(t *testing.T) {
	dir := t.TempDir()
	started := make(chan struct{}, 4)
	gate := make(chan struct{})
	pool := newAvatarPool(func(string) (*string, error) { started <- struct{}{}; <-gate; return nil, nil }, dir, 4)
	past := time.Now().Add(-25 * time.Hour)
	start := time.Now()
	for i := 0; i < 1500; i++ {
		jid := fmt.Sprintf("%08d@s.whatsapp.net", i)
		path := filepath.Join(dir, avatarMarkerHash(jid)+".png")
		if err := os.WriteFile(path, []byte("old"), 0600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(path, past, past); err != nil {
			t.Fatal(err)
		}
		pool.request(jid, func(*string, error) {})
	}
	pool.mu.Lock()
	count := len(pool.pending)
	pool.mu.Unlock()
	if count != 1500 {
		t.Fatalf("refreshes lost: %d", count)
	}
	if len(started) > 1+int(time.Since(start)/time.Second) {
		t.Fatal("background refreshes started in a burst")
	}
	pool.clear()
	close(gate)
	pool.close()
}
