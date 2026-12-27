package main

import (
	"crypto/sha256"
	"encoding/base64"
	"os"
	"path/filepath"
	"time"
)

const maxAvatarRefreshQueue = 1500

// Called with p.mu held: serialize stale delivery with invalidation events.
func (p *avatarPool) stale(jid string) (*string, bool) {
	if task := p.pending[jid]; task != nil && task.invalidated {
		return nil, false
	}
	if cached, ok := p.cached(jid); ok && cached.err == nil {
		return nil, false
	}
	path := filepath.Join(p.dir, avatarMarkerHash(jid)+".png")
	info, err := os.Stat(path)
	if err != nil || info.Size() >= 2<<20 || p.now().Sub(info.ModTime()) < 24*time.Hour {
		return nil, false
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, false
	}
	value := "data:image/png;base64," + base64.StdEncoding.EncodeToString(b)
	return &value, true
}

// Called with p.mu held. The background queue is bounded independently of
// explicit requests; the existing workers still limit network concurrency.
func (p *avatarPool) refresh(jid string, previous *string) {
	if _, ok := p.pending[jid]; ok {
		return
	}
	if _, ok := p.cached(jid); ok {
		return
	}
	if len(p.refreshQueue) >= maxAvatarRefreshQueue {
		oldest := p.refreshQueue[0]
		delete(p.pending, oldest.jid)
		copy(p.refreshQueue, p.refreshQueue[1:])
		p.refreshQueue[len(p.refreshQueue)-1] = nil
		p.refreshQueue = p.refreshQueue[:len(p.refreshQueue)-1]
	}
	hash := sha256.Sum256([]byte(*previous))
	task := &avatarTask{jid: jid, previous: &hash, background: true}
	p.pending[jid] = task
	p.refreshQueue = append(p.refreshQueue, task)
	p.cond.Broadcast()
}

func (p *avatarPool) removePictures(jid string) {
	hash := avatarMarkerHash(jid)
	_ = os.Remove(filepath.Join(p.dir, hash+".png"))
	_ = os.Remove(filepath.Join(p.dir, hash+"-full.png"))
}

func (p *avatarPool) invalidate(jid string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	// Solo caduca la descarga que ya está en vuelo: una tarea aún no empezada
	// descargará la foto nueva cuando le toque.
	for task := range p.active {
		if task.jid != jid || task.invalidated {
			continue
		}
		task.invalidated = true
		if task.cancel != nil {
			task.cancel()
		}
	}
	p.removePictures(jid)
	p.clearMarkers(jid)
}

// clear cancels queued work and invalidates running work at account boundaries.
// Responde una sola vez a cada solicitante, también a los encadenados, y deja
// pending vacío.
func (p *avatarPool) clear() {
	p.mu.Lock()
	var waiters []avatarResponder
	seen := make(map[*avatarTask]bool)
	var visit func(task *avatarTask)
	visit = func(task *avatarTask) {
		for task != nil && !seen[task] {
			seen[task] = true
			task.invalidated = true
			if task.cancel != nil {
				task.cancel()
			}
			if !task.active {
				waiters = append(waiters, task.waiters...)
				task.waiters = nil
			}
			task = task.next
		}
	}
	for _, task := range p.pending {
		visit(task)
	}
	for _, task := range p.queue {
		visit(task)
	}
	for _, task := range p.refreshQueue {
		visit(task)
	}
	for task := range p.active {
		visit(task)
	}
	clear(p.pending)
	p.queue = nil
	p.refreshQueue = nil
	p.mu.Unlock()
	for _, respond := range waiters {
		respond(nil, errAvatarRemembered)
	}
}

// clearVolatile drops queued refreshes without rejecting visible requests; a
// delayed lock notice must not suspend or cancel a newly unlocked view.
func (p *avatarPool) clearVolatile() {
	p.mu.Lock()
	for _, task := range p.refreshQueue {
		if p.pending[task.jid] == task {
			delete(p.pending, task.jid)
		}
	}
	p.refreshQueue = nil
	p.mu.Unlock()
}

func (p *avatarPool) blockAccount() {
	p.mu.Lock()
	p.accountBlocked = true
	p.mu.Unlock()
	p.clear()
}

func (p *avatarPool) unblockAccount() {
	p.mu.Lock()
	p.accountBlocked = false
	p.mu.Unlock()
}
