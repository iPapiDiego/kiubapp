package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const (
	avatarWorkers   = 4
	avatarAbsentTTL = time.Hour
	avatarErrorTTL  = 5 * time.Minute
)

var errAvatarRemembered = errors.New("avatar unavailable")

type avatarFetcher func(jid string) (*string, error)
type avatarResponder func(png *string, err error)

type avatarTask struct {
	jid     string
	waiters []avatarResponder
}

type avatarPool struct {
	fetch   avatarFetcher
	dir     string
	now     func() time.Time
	mu      sync.Mutex
	cond    *sync.Cond
	queue   []*avatarTask
	pending map[string]*avatarTask
	closed  bool
	wg      sync.WaitGroup
}

func newAvatarPool(fetch avatarFetcher, dir string, workers int) *avatarPool {
	if workers <= 0 {
		workers = avatarWorkers
	}
	pool := &avatarPool{
		fetch:   fetch,
		dir:     dir,
		now:     time.Now,
		pending: make(map[string]*avatarTask),
	}
	pool.cond = sync.NewCond(&pool.mu)
	for i := 0; i < workers; i++ {
		pool.wg.Add(1)
		go pool.worker()
	}
	return pool
}

func (p *avatarPool) request(jid string, respond avatarResponder) {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		respond(nil, errors.New("avatar unavailable"))
		return
	}
	if task, ok := p.pending[jid]; ok {
		task.waiters = append(task.waiters, respond)
		p.mu.Unlock()
		return
	}
	task := &avatarTask{jid: jid, waiters: []avatarResponder{respond}}
	p.pending[jid] = task
	p.queue = append(p.queue, task)
	p.cond.Signal()
	p.mu.Unlock()
}

func (p *avatarPool) close() {
	p.mu.Lock()
	p.closed = true
	p.cond.Broadcast()
	p.mu.Unlock()
	p.wg.Wait()
}

func (p *avatarPool) worker() {
	defer p.wg.Done()
	for {
		p.mu.Lock()
		for len(p.queue) == 0 && !p.closed {
			p.cond.Wait()
		}
		if len(p.queue) == 0 && p.closed {
			p.mu.Unlock()
			return
		}
		task := p.queue[0]
		p.queue = p.queue[1:]
		p.mu.Unlock()

		png, err := p.resolve(task.jid)

		p.mu.Lock()
		delete(p.pending, task.jid)
		waiters := append([]avatarResponder(nil), task.waiters...)
		p.mu.Unlock()
		for _, respond := range waiters {
			respond(png, err)
		}
	}
}

func (p *avatarPool) resolve(jid string) (*string, error) {
	if cached, ok := p.cached(jid); ok {
		return cached.png, cached.err
	}
	png, err := p.fetch(jid)
	if err != nil {
		p.remember(jid, ".error")
		return nil, err
	}
	if png == nil {
		p.remember(jid, ".absent")
		return nil, nil
	}
	p.clearMarkers(jid)
	return png, nil
}

type avatarCached struct {
	png *string
	err error
}

func (p *avatarPool) cached(jid string) (avatarCached, bool) {
	hash := avatarMarkerHash(jid)
	now := p.now()
	for _, item := range []struct {
		suffix string
		ttl    time.Duration
		err    error
	}{
		{".absent", avatarAbsentTTL, nil},
		{".error", avatarErrorTTL, errAvatarRemembered},
	} {
		path := filepath.Join(p.dir, hash+item.suffix)
		info, err := os.Stat(path)
		if err != nil {
			continue
		}
		age := now.Sub(info.ModTime())
		if age >= 0 && age < item.ttl {
			return avatarCached{err: item.err}, true
		}
		_ = os.Remove(path)
	}
	return avatarCached{}, false
}

func (p *avatarPool) remember(jid, suffix string) {
	if p.dir == "" {
		return
	}
	if err := os.MkdirAll(p.dir, 0700); err != nil {
		return
	}
	_ = os.Chmod(p.dir, 0700)
	hash := avatarMarkerHash(jid)
	other := ".absent"
	if suffix == ".absent" {
		other = ".error"
	}
	_ = os.Remove(filepath.Join(p.dir, hash+other))
	path := filepath.Join(p.dir, hash+suffix)
	if err := os.WriteFile(path, nil, 0600); err != nil {
		return
	}
	_ = os.Chmod(path, 0600)
	now := p.now()
	_ = os.Chtimes(path, now, now)
}

func (p *avatarPool) clearMarkers(jid string) {
	if p.dir == "" {
		return
	}
	hash := avatarMarkerHash(jid)
	_ = os.Remove(filepath.Join(p.dir, hash+".absent"))
	_ = os.Remove(filepath.Join(p.dir, hash+".error"))
}

func avatarMarkerHash(jid string) string {
	sum := sha256.Sum256([]byte(jid))
	return hex.EncodeToString(sum[:])
}
