package waclient

import (
	"context"
	"errors"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/store"
)

// Lotes pequeños y con pausa: son consultas al servidor, nunca al teléfono.
const (
	nameBatch        = 10
	namePause        = 5 * time.Second
	nameQueryTimeout = 20 * time.Second
)

// startNameLookup pregunta por los chats directos sin ningún nombre.
func (c *Client) startNameLookup() {
	ctx, finish, ok := c.startOperation()
	if !ok {
		return
	}
	c.mu.Lock()
	if c.names.looking || c.names.lookupFailed || c.closing {
		c.mu.Unlock()
		finish()
		return
	}
	c.names.looking = true
	c.mu.Unlock()
	go func() {
		defer finish()
		defer func() { c.mu.Lock(); c.names.looking = false; c.mu.Unlock() }()
		c.lookupNames(ctx)
	}()
}

// resetNameLookup permite reintentar tras un fallo en la conexión siguiente.
func (c *Client) resetNameLookup() {
	c.mu.Lock()
	c.names.lookupFailed = false
	c.mu.Unlock()
}

func (c *Client) lookupNames(ctx context.Context) {
	cli := c.currentWA()
	if cli == nil || cli.Store.ID == nil || cli.Store.Contacts == nil || c.chats == nil {
		return
	}
	// Con bloques sin procesar aún pueden llegar esos nombres.
	if pending, err := c.chats.PendingHistory(); err != nil || len(pending) > 0 {
		return
	}
	todo := c.unnamedChats(ctx, cli)
	pause := c.names.pause
	if pause == 0 {
		pause = namePause
	}
	for start := 0; start < len(todo) && ctx.Err() == nil; start += nameBatch {
		if start > 0 {
			select {
			case <-ctx.Done():
				return
			case <-time.After(pause):
			}
		}
		batch := todo[start:min(start+nameBatch, len(todo))]
		if !c.lookupBatch(ctx, cli, batch) {
			return
		}
	}
}

// unnamedChats son los directos sin agenda, nombre público ni empresa, no consultados.
func (c *Client) unnamedChats(ctx context.Context, cli *whatsmeow.Client) []types.JID {
	asked := c.chats.NameLookups(time.Now())
	own := cli.Store.GetJID().ToNonAD()
	out := []types.JID{}
	for _, archived := range []bool{false, true} {
		q := store.Query{Filter: "all", Archived: archived, Limit: 200}
		for ctx.Err() == nil {
			page, err := c.chats.List(q)
			if err != nil {
				return out
			}
			for _, chat := range page.Chats {
				jid, err := types.ParseJID(chat.JID)
				if err != nil || jid == own || jid.User == "" || jid.User == "0" || asked[chat.JID] ||
					(jid.Server != types.DefaultUserServer && jid.Server != types.HiddenUserServer) {
					continue
				}
				if c.contactName(ctx, cli, jid) == "" {
					out = append(out, jid)
				}
			}
			if page.NextCursor == nil {
				break
			}
			q.Cursor = page.NextCursor
		}
	}
	return out
}

func (c *Client) lookupBatch(ctx context.Context, cli *whatsmeow.Client, batch []types.JID) bool {
	queryCtx, cancel := context.WithTimeout(ctx, nameQueryTimeout)
	defer cancel()
	query := c.names.userInfo
	if query == nil {
		query = func(ctx context.Context, jids []types.JID) (map[types.JID]types.UserInfo, error) {
			if !cli.IsConnected() {
				return nil, errors.New("unavailable")
			}
			return cli.GetUserInfo(ctx, jids)
		}
	}
	users, err := query(queryCtx, batch)
	if err != nil {
		c.mu.Lock()
		c.names.lookupFailed = true
		c.mu.Unlock()
		return false
	}
	ids := make([]string, 0, len(batch))
	for _, jid := range batch {
		ids = append(ids, jid.String())
		name := c.contactName(ctx, cli, jid)
		if verified := users[jid].VerifiedName; name == "" && verified != nil {
			name = verified.Details.GetVerifiedName()
		}
		if name != "" {
			c.reconcile(jid, name, chatSettings(ctx, cli.Store, jid))
		}
	}
	_ = c.chats.MarkNameLookups(ids, time.Now())
	return true
}
