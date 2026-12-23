package main

import (
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type testClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *testClock) Advance(d time.Duration) {
	c.mu.Lock()
	c.now = c.now.Add(d)
	c.mu.Unlock()
}

func awaitAvatar(t *testing.T, pool *avatarPool, jid string) (*string, error) {
	t.Helper()
	done := make(chan struct{})
	var png *string
	var err error
	pool.request(jid, func(v *string, e error) {
		png, err = v, e
		close(done)
	})
	select {
	case <-done:
		return png, err
	case <-time.After(2 * time.Second):
		t.Fatal("avatar request timed out")
		return nil, nil
	}
}

func TestAvatarPoolLimitsConcurrency(t *testing.T) {
	dir := t.TempDir()
	var active, peak atomic.Int64
	pool := newAvatarPool(func(jid string) (*string, error) {
		now := active.Add(1)
		for {
			old := peak.Load()
			if now <= old || peak.CompareAndSwap(old, now) {
				break
			}
		}
		time.Sleep(30 * time.Millisecond)
		active.Add(-1)
		v := "data:" + jid
		return &v, nil
	}, dir, avatarWorkers)
	defer pool.close()

	var wg sync.WaitGroup
	for i := 0; i < 12; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			if _, err := awaitAvatar(t, pool, fmt.Sprintf("user-%d@s.whatsapp.net", i)); err != nil {
				t.Errorf("unexpected error: %v", err)
			}
		}(i)
	}
	wg.Wait()
	if peak.Load() > avatarWorkers {
		t.Fatalf("concurrency peaked at %d, want <= %d", peak.Load(), avatarWorkers)
	}
}

func TestAvatarPoolCoalescesSameJID(t *testing.T) {
	dir := t.TempDir()
	var calls atomic.Int64
	pool := newAvatarPool(func(string) (*string, error) {
		calls.Add(1)
		time.Sleep(40 * time.Millisecond)
		v := "png"
		return &v, nil
	}, dir, avatarWorkers)
	defer pool.close()

	const jid = "12345678@s.whatsapp.net"
	var wg sync.WaitGroup
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			png, err := awaitAvatar(t, pool, jid)
			if err != nil || png == nil || *png != "png" {
				t.Errorf("unexpected result png=%v err=%v", png, err)
			}
		}()
	}
	wg.Wait()
	if calls.Load() != 1 {
		t.Fatalf("fetch called %d times, want 1", calls.Load())
	}
}

func TestAvatarPoolRemembersAbsenceAcrossInstances(t *testing.T) {
	dir := t.TempDir()
	clock := &testClock{now: time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)}
	newPool := func(calls *atomic.Int64) *avatarPool {
		pool := newAvatarPool(func(string) (*string, error) {
			calls.Add(1)
			return nil, nil
		}, dir, avatarWorkers)
		pool.now = clock.Now
		return pool
	}
	var calls atomic.Int64
	pool := newPool(&calls)
	png, err := awaitAvatar(t, pool, "absent@s.whatsapp.net")
	if err != nil || png != nil {
		t.Fatalf("first call: png=%v err=%v", png, err)
	}
	pool.close()
	if calls.Load() != 1 {
		t.Fatalf("calls = %d, want 1", calls.Load())
	}

	pool = newPool(&calls)
	if png, err := awaitAvatar(t, pool, "absent@s.whatsapp.net"); err != nil || png != nil {
		t.Fatalf("cached call: png=%v err=%v", png, err)
	}
	if calls.Load() != 1 {
		t.Fatalf("cached calls = %d, want 1", calls.Load())
	}
	clock.Advance(30 * time.Minute)
	if _, _ = awaitAvatar(t, pool, "absent@s.whatsapp.net"); calls.Load() != 1 {
		t.Fatalf("within TTL calls = %d, want 1", calls.Load())
	}
	clock.Advance(31 * time.Minute)
	if _, _ = awaitAvatar(t, pool, "absent@s.whatsapp.net"); calls.Load() != 2 {
		t.Fatalf("expired calls = %d, want 2", calls.Load())
	}
	pool.close()
}

func TestAvatarPoolRemembersErrorsForFiveMinutes(t *testing.T) {
	dir := t.TempDir()
	clock := &testClock{now: time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)}
	var calls atomic.Int64
	pool := newAvatarPool(func(string) (*string, error) {
		calls.Add(1)
		return nil, errors.New("network down")
	}, dir, avatarWorkers)
	pool.now = clock.Now
	defer pool.close()

	for i := 0; i < 2; i++ {
		if _, err := awaitAvatar(t, pool, "err@s.whatsapp.net"); err == nil {
			t.Fatal("expected remembered error")
		}
	}
	if calls.Load() != 1 {
		t.Fatalf("calls = %d, want 1", calls.Load())
	}
	clock.Advance(4 * time.Minute)
	if _, err := awaitAvatar(t, pool, "err@s.whatsapp.net"); err == nil {
		t.Fatal("expected remembered error within TTL")
	}
	if calls.Load() != 1 {
		t.Fatalf("within TTL calls = %d, want 1", calls.Load())
	}
	clock.Advance(2 * time.Minute)
	if _, err := awaitAvatar(t, pool, "err@s.whatsapp.net"); err == nil {
		t.Fatal("expected retried error")
	}
	if calls.Load() != 2 {
		t.Fatalf("expired calls = %d, want 2", calls.Load())
	}
}
