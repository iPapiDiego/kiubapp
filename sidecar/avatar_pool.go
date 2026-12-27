package main

import (
	"context"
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
	jid         string
	waiters     []avatarResponder
	previous    *[32]byte
	invalidated bool
	background  bool
	active      bool
	next        *avatarTask
	cancel      context.CancelFunc
}

type avatarPool struct {
	fetch          avatarFetcher
	fetchContext   func(context.Context, string) (*string, error)
	dir            string
	now            func() time.Time
	mu             sync.Mutex
	cond           *sync.Cond
	queue          []*avatarTask
	refreshQueue   []*avatarTask
	pending        map[string]*avatarTask
	active         map[*avatarTask]bool
	closed         bool
	accountBlocked bool
	wg             sync.WaitGroup
	changed        func(string)
	stop           chan struct{}
	nextRefresh    time.Time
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
		active:  make(map[*avatarTask]bool),
		stop:    make(chan struct{}),
	}
	pool.cond = sync.NewCond(&pool.mu)
	for i := 0; i < max(1, workers-1); i++ {
		pool.wg.Add(1)
		go pool.worker(false)
	}
	pool.wg.Add(1)
	go pool.worker(true)
	return pool
}

func (p *avatarPool) request(jid string, respond avatarResponder) {
	p.mu.Lock()
	if p.accountBlocked {
		p.mu.Unlock()
		respond(nil, errors.New("avatar unavailable"))
		return
	}
	if previous, ok := p.stale(jid); ok && !p.closed {
		p.refresh(jid, previous)
		p.mu.Unlock()
		respond(previous, nil)
		return
	}
	if p.closed {
		p.mu.Unlock()
		respond(nil, errors.New("avatar unavailable"))
		return
	}
	if task, ok := p.pending[jid]; ok {
		if task.background && task.active && !task.invalidated {
			task.invalidated = true
			if task.cancel != nil {
				task.cancel()
			}
		}
		if task.invalidated {
			replacement := &avatarTask{jid: jid, waiters: []avatarResponder{respond}}
			if !task.active && p.removeQueued(task) {
				oldWaiters := task.waiters
				p.pending[jid] = replacement
				p.queue = append(p.queue, replacement)
				p.cond.Broadcast()
				p.mu.Unlock()
				for _, old := range oldWaiters {
					old(nil, errors.New("avatar invalidated"))
				}
				return
			}
			task.next = replacement
			p.pending[jid] = replacement
			p.mu.Unlock()
			return
		}
		task.waiters = append(task.waiters, respond)
		if task.background && !task.active {
			p.promote(task)
		}
		p.mu.Unlock()
		return
	}
	task := &avatarTask{jid: jid, waiters: []avatarResponder{respond}}
	p.pending[jid] = task
	p.queue = append(p.queue, task)
	p.cond.Broadcast()
	p.mu.Unlock()
}

func (p *avatarPool) close() {
	p.mu.Lock()
	if !p.closed {
		p.closed = true
		close(p.stop)
	}
	p.cond.Broadcast()
	p.mu.Unlock()
	p.clear()
	p.wg.Wait()
}

func (p *avatarPool) worker(background bool) {
	defer p.wg.Done()
	for {
		task := p.nextTask(background)
		if task == nil {
			return
		}
		ctx, cancel := context.WithCancel(context.Background())
		p.mu.Lock()
		task.cancel = cancel
		skip := task.invalidated || p.closed
		p.mu.Unlock()
		var png *string
		var err error
		if !skip {
			png, err = p.resolve(ctx, task.jid)
		}
		cancel()

		p.mu.Lock()
		if p.pending[task.jid] == task {
			delete(p.pending, task.jid)
		}
		invalidated := task.invalidated
		waiters := append([]avatarResponder(nil), task.waiters...)
		changed := false
		if invalidated {
			p.removePictures(task.jid)
			p.clearMarkers(task.jid)
			png, err = nil, errors.New("avatar invalidated")
		} else if task.previous != nil && err == nil && (png == nil || sha256.Sum256([]byte(*png)) != *task.previous) && p.changed != nil {
			changed = true
		}
		var cancelled []avatarResponder
		next := task.next
		task.next = nil
		for next != nil && next.invalidated {
			cancelled = append(cancelled, next.waiters...)
			next.waiters = nil
			next = next.next
		}
		if next != nil {
			p.queue = append(p.queue, next)
			p.cond.Broadcast()
		} else if pending := p.pending[task.jid]; pending != nil && pending.invalidated &&
			!pending.active && !p.queued(pending) {
			// Ninguna tarea encadenada sobrevive: no puede quedar un pending huérfano.
			delete(p.pending, task.jid)
		}
		task.active = false
		delete(p.active, task)
		p.mu.Unlock()
		if changed {
			p.changed(task.jid)
		}
		for _, respond := range cancelled {
			respond(nil, errors.New("avatar invalidated"))
		}
		for _, respond := range waiters {
			respond(png, err)
		}
	}
}

func (p *avatarPool) resolve(ctx context.Context, jid string) (*string, error) {
	if cached, ok := p.cached(jid); ok {
		return cached.png, cached.err
	}
	var png *string
	var err error
	if p.fetchContext != nil {
		png, err = p.fetchContext(ctx, jid)
	} else {
		png, err = p.fetch(jid)
	}
	if err != nil {
		if ctx.Err() == nil {
			p.remember(jid, ".error")
		}
		return nil, err
	}
	if png == nil {
		p.removePictures(jid)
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
