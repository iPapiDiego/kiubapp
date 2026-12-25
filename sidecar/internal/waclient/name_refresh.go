package waclient

import (
	"context"
	"time"

	"go.mau.fi/whatsmeow/types"
)

// nameQuiet agrupa los bloques de historial: se reconcilia cuando dejan de llegar.
const nameQuiet = 10 * time.Second

// nameState agrupa los refrescos de nombres y las consultas; protegido por Client.mu.
type nameState struct {
	quiet        time.Duration // cero usa nameQuiet
	pause        time.Duration // entre lotes de consulta; cero usa namePause
	userInfo     func(context.Context, []types.JID) (map[types.JID]types.UserInfo, error)
	requests     uint64
	refreshing   bool
	looking      bool
	lookupFailed bool
}

// scheduleNameRefresh reconcilia LID y contactos en segundo plano, una sola vez
// por ráfaga de bloques y sin ocupar el lector de mensajes.
func (c *Client) scheduleNameRefresh() {
	ctx, finish, ok := c.startOperation()
	if !ok {
		return
	}
	c.mu.Lock()
	c.names.requests++
	if c.names.refreshing {
		c.mu.Unlock()
		finish()
		return
	}
	c.names.refreshing = true
	quiet := c.names.quiet
	c.mu.Unlock()
	if quiet == 0 {
		quiet = nameQuiet
	}
	go func() {
		defer finish()
		c.runNameRefresh(ctx, quiet)
		c.startNameLookup()
	}()
}

func (c *Client) nameRequests() uint64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.names.requests
}

// runNameRefresh espera a la calma y repite si llegó algo mientras reconciliaba.
func (c *Client) runNameRefresh(ctx context.Context, quiet time.Duration) {
	done := uint64(0)
	for {
		seen := c.nameRequests()
		select {
		case <-ctx.Done():
		case <-time.After(quiet):
			if seen != c.nameRequests() {
				continue
			}
			c.refreshNames(ctx)
			done = seen
		}
		c.mu.Lock()
		if ctx.Err() != nil || done == c.names.requests {
			c.names.refreshing = false
			c.mu.Unlock()
			return
		}
		c.mu.Unlock()
	}
}

func (c *Client) refreshNames(parent context.Context) {
	cli := c.currentWA()
	if cli == nil || cli.Store.ID == nil || cli.Store.Contacts == nil {
		return
	}
	ctx, cancel := context.WithTimeout(parent, 45*time.Second)
	defer cancel()
	c.reconcileLIDs(ctx)
	c.reconcileContacts(ctx, cli)
}
