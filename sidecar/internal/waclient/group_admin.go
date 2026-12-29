package waclient

import (
	"context"
	"sync"
	"time"

	"go.mau.fi/whatsmeow/types"
)

type adminCacheEntry struct {
	admins  map[types.JID]bool
	expires time.Time
}

type adminFlight struct {
	generation uint64
	done       chan struct{}
	admins     map[types.JID]bool
	ok         bool
}

type groupAdminVerifier struct {
	mu         sync.Mutex
	cache      map[types.JID]adminCacheEntry
	inflight   map[types.JID]*adminFlight
	generation uint64
	tokens     float64
	last       time.Time
	slots      chan struct{}
	fetch      func(context.Context, types.JID) (*types.GroupInfo, error)
}

func newGroupAdminVerifier(fetch func(context.Context, types.JID) (*types.GroupInfo, error)) *groupAdminVerifier {
	return &groupAdminVerifier{
		cache:    make(map[types.JID]adminCacheEntry),
		inflight: make(map[types.JID]*adminFlight),
		tokens:   4,
		last:     time.Now(),
		slots:    make(chan struct{}, 4),
		fetch:    fetch,
	}
}
func (v *groupAdminVerifier) invalidate(group types.JID) {
	v.mu.Lock()
	defer v.mu.Unlock()
	delete(v.cache, group.ToNonAD())
	v.generation++
}
func (v *groupAdminVerifier) clear() {
	v.mu.Lock()
	defer v.mu.Unlock()
	clear(v.cache)
	v.generation++
}
func hasAdmin(admins map[types.JID]bool, actors []types.JID) bool {
	for _, actor := range actors {
		if !actor.IsEmpty() && admins[actor.ToNonAD()] {
			return true
		}
	}
	return false
}

func (v *groupAdminVerifier) check(ctx context.Context, group types.JID, actors []types.JID) bool {
	if group.Server != types.GroupServer {
		return false
	}
	group = group.ToNonAD()
	for {
		if ctx.Err() != nil {
			return false
		}
		now := time.Now()
		v.mu.Lock()
		if entry, ok := v.cache[group]; ok && now.Before(entry.expires) {
			allowed := hasAdmin(entry.admins, actors)
			v.mu.Unlock()
			return allowed
		}
		generation := v.generation
		if flight := v.inflight[group]; flight != nil {
			if flight.generation != generation {
				v.mu.Unlock()
				select {
				case <-flight.done:
					continue
				case <-ctx.Done():
					return false
				}
			}
			v.mu.Unlock()
			select {
			case <-flight.done:
				v.mu.Lock()
				if flight.generation != v.generation || !flight.ok {
					v.mu.Unlock()
					return false
				}
				if entry, ok := v.cache[group]; ok && time.Now().Before(entry.expires) {
					allowed := hasAdmin(entry.admins, actors)
					v.mu.Unlock()
					return allowed
				}
				allowed := hasAdmin(flight.admins, actors)
				v.mu.Unlock()
				return allowed
			case <-ctx.Done():
				return false
			}
		}
		if elapsed := now.Sub(v.last).Seconds(); elapsed > 0 {
			v.tokens += elapsed
			if v.tokens > 4 {
				v.tokens = 4
			}
			v.last = now
		}
		if v.tokens < 1 || len(v.slots) >= cap(v.slots) {
			v.mu.Unlock()
			timer := time.NewTimer(20 * time.Millisecond)
			select {
			case <-ctx.Done():
				if !timer.Stop() {
					select {
					case <-timer.C:
					default:
					}
				}
				return false
			case <-timer.C:
			}
			continue
		}
		v.tokens--
		v.slots <- struct{}{}
		flight := &adminFlight{generation: generation, done: make(chan struct{})}
		v.inflight[group] = flight
		v.mu.Unlock()

		info, err := v.fetch(ctx, group)
		var admins map[types.JID]bool
		if err == nil && info != nil && ctx.Err() == nil {
			admins = make(map[types.JID]bool)
			for _, p := range info.Participants {
				if !p.IsAdmin && !p.IsSuperAdmin {
					continue
				}
				for _, jid := range []types.JID{p.JID, p.PhoneNumber, p.LID} {
					if !jid.IsEmpty() {
						admins[jid.ToNonAD()] = true
					}
				}
			}
		}

		v.mu.Lock()
		delete(v.inflight, group)
		<-v.slots
		if generation != v.generation || err != nil || admins == nil {
			flight.ok = false
			close(flight.done)
			v.mu.Unlock()
			return false
		}
		if len(v.cache) >= 128 {
			for key := range v.cache {
				delete(v.cache, key)
				break
			}
		}
		v.cache[group] = adminCacheEntry{admins: admins, expires: time.Now().Add(5 * time.Second)}
		flight.admins = admins
		flight.ok = true
		close(flight.done)
		allowed := hasAdmin(admins, actors)
		v.mu.Unlock()
		return allowed
	}
}

// verifyGroupAdmin schedules network verification without blocking the event handler.
func (c *Client) verifyGroupAdmin(info types.MessageInfo, done func(bool)) {
	parent, finish, ok := c.startOperation()
	if !ok {
		return
	}
	go func() {
		defer finish()
		ctx, cancel := context.WithTimeout(parent, 5*time.Second)
		defer cancel()
		allowed := c.groupAdmins.check(ctx, info.Chat, []types.JID{info.Sender, info.SenderAlt})
		done(allowed)
	}()
}
