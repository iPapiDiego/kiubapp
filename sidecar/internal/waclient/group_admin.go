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
type groupAdminVerifier struct {
	mu         sync.Mutex
	cache      map[types.JID]adminCacheEntry
	generation uint64
	tokens     float64
	last       time.Time
	slots      chan struct{}
	fetch      func(context.Context, types.JID) (*types.GroupInfo, error)
}

func newGroupAdminVerifier(fetch func(context.Context, types.JID) (*types.GroupInfo, error)) *groupAdminVerifier {
	return &groupAdminVerifier{cache: make(map[types.JID]adminCacheEntry), tokens: 4, last: time.Now(), slots: make(chan struct{}, 4), fetch: fetch}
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
	if group.Server != types.GroupServer || ctx.Err() != nil {
		return false
	}
	group = group.ToNonAD()
	now := time.Now()
	v.mu.Lock()
	if entry, ok := v.cache[group]; ok && now.Before(entry.expires) {
		allowed := hasAdmin(entry.admins, actors)
		v.mu.Unlock()
		return allowed
	}
	elapsed := now.Sub(v.last).Seconds()
	v.tokens += elapsed
	if v.tokens > 4 {
		v.tokens = 4
	}
	v.last = now
	if v.tokens < 1 {
		v.mu.Unlock()
		return false
	}
	select {
	case v.slots <- struct{}{}:
	default:
		v.mu.Unlock()
		return false
	}
	v.tokens--
	generation := v.generation
	v.mu.Unlock()
	defer func() { <-v.slots }()
	info, err := v.fetch(ctx, group)
	if err != nil || info == nil || ctx.Err() != nil {
		return false
	}
	admins := make(map[types.JID]bool)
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
	v.mu.Lock()
	defer v.mu.Unlock()
	if generation != v.generation || ctx.Err() != nil {
		return false
	}
	if len(v.cache) >= 128 {
		for key := range v.cache {
			delete(v.cache, key)
			break
		}
	}
	v.cache[group] = adminCacheEntry{admins: admins, expires: time.Now().Add(5 * time.Second)}
	return hasAdmin(admins, actors)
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
		if ctx.Err() == nil {
			done(allowed)
		}
	}()
}
