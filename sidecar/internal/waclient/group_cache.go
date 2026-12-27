package waclient

import (
	"context"
	"sync"
	"time"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

const (
	groupCacheTTL   = 10 * time.Minute
	groupCacheSize  = 256
	groupCacheBurst = 4
)

type groupAnswer struct {
	value   any
	err     error
	expires time.Time
	done    chan struct{}
}

// groupCache guarda 10 minutos la ficha de cada grupo y la lista de grupos, con
// una sola petición en vuelo por clave y un límite global (4 seguidas, luego
// una por segundo). El valor cero sirve.
type groupCache struct {
	mu      sync.Mutex
	entries map[types.JID]*groupAnswer
	tokens  float64
	last    time.Time
}

// load devuelve lo guardado, espera la petición en vuelo o hace una nueva.
func (g *groupCache) load(ctx context.Context, key types.JID, fetch func(context.Context) (any, error)) (any, error) {
	g.mu.Lock()
	if entry := g.entries[key]; entry != nil && (entry.done != nil || time.Now().Before(entry.expires)) {
		done := entry.done
		g.mu.Unlock()
		if done != nil {
			select {
			case <-done:
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}
		g.mu.Lock()
		defer g.mu.Unlock()
		return entry.value, entry.err
	}
	if g.entries == nil || len(g.entries) >= groupCacheSize {
		g.entries = map[types.JID]*groupAnswer{}
	}
	done := make(chan struct{})
	entry := &groupAnswer{done: done}
	g.entries[key] = entry
	wait := g.reserve()
	g.mu.Unlock()

	var value any
	var err error
	select {
	case <-time.After(wait):
		value, err = fetch(ctx)
	case <-ctx.Done():
		err = ctx.Err()
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	entry.value, entry.err, entry.done = value, err, nil
	entry.expires = time.Now().Add(groupCacheTTL)
	// Un fallo no se guarda; lo invalidado durante la petición ya no está.
	if err != nil && g.entries[key] == entry {
		delete(g.entries, key)
	}
	close(done)
	return value, err
}

// reserve gasta una ficha y devuelve cuánto hay que esperar (con g.mu).
func (g *groupCache) reserve() time.Duration {
	now := time.Now()
	if g.last.IsZero() {
		g.tokens = groupCacheBurst
	} else {
		g.tokens = min(groupCacheBurst, g.tokens+now.Sub(g.last).Seconds())
	}
	g.last = now
	g.tokens--
	if g.tokens >= 0 {
		return 0
	}
	return time.Duration(-g.tokens * float64(time.Second))
}

func (g *groupCache) info(ctx context.Context, jid types.JID, fetch func(context.Context, types.JID) (*types.GroupInfo, error)) (*types.GroupInfo, error) {
	value, err := g.load(ctx, jid.ToNonAD(), func(ctx context.Context) (any, error) { return fetch(ctx, jid) })
	info, _ := value.(*types.GroupInfo)
	return info, err
}

func (g *groupCache) joined(ctx context.Context, fetch func(context.Context) ([]*types.GroupInfo, error)) ([]*types.GroupInfo, error) {
	value, err := g.load(ctx, types.EmptyJID, func(ctx context.Context) (any, error) { return fetch(ctx) })
	groups, _ := value.([]*types.GroupInfo)
	return groups, err
}

// invalidate olvida un grupo y la lista completa.
func (g *groupCache) invalidate(jid types.JID) {
	g.mu.Lock()
	defer g.mu.Unlock()
	delete(g.entries, jid.ToNonAD())
	delete(g.entries, types.EmptyJID)
}

func (g *groupCache) clear() {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.entries = nil
}

// ClearPrivacyCache forgets group answers without suspending future requests.
func (c *Client) ClearPrivacyCache() {
	c.groups.clear()
}

// forgetGroups invalida lo guardado cuando un grupo cambia (group_changed).
func (c *Client) forgetGroups(event any) {
	switch v := event.(type) {
	case *events.GroupInfo:
		c.groups.invalidate(v.JID)
		if c.groupAdmins != nil {
			c.groupAdmins.invalidate(v.JID)
		}
	case *events.JoinedGroup:
		c.groups.invalidate(v.JID)
	}
}

// groupIsAdmin busca entre los participantes a esta cuenta (número o LID).
func groupIsAdmin(info *types.GroupInfo, own []types.JID) bool {
	if info == nil {
		return false
	}
	admins := map[types.JID]bool{}
	for _, p := range info.Participants {
		if p.IsAdmin || p.IsSuperAdmin {
			for _, jid := range []types.JID{p.JID, p.PhoneNumber, p.LID} {
				if !jid.IsEmpty() {
					admins[jid.ToNonAD()] = true
				}
			}
		}
	}
	return hasAdmin(admins, own)
}
