package sync

import (
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/store"
)

// favorites aplica la lista completa publicada por app state.
func (e *Engine) favorites(v *events.AppState) {
	wanted := map[string]types.JID{}
	for _, item := range v.GetFavoritesAction().GetFavorites() {
		jid, err := types.ParseJID(item.GetID())
		if err == nil && !jid.IsEmpty() {
			jid = e.Canonical(jid)
			wanted[jid.String()] = jid
		}
	}
	for _, archived := range []bool{false, true} {
		q := store.Query{Filter: "all", Archived: archived, Limit: 200}
		for {
			p, err := e.Store.List(q)
			if err != nil {
				return
			}
			for _, c := range p.Chats {
				_, ok := wanted[c.JID]
				if c.Favorite != ok {
					jid, err := types.ParseJID(c.JID)
					if err == nil {
						e.update(jid, func(c *store.Chat) { c.Favorite = ok })
					}
				}
				delete(wanted, c.JID)
			}
			if p.NextCursor == nil {
				break
			}
			q.Cursor = p.NextCursor
		}
	}
	for _, jid := range wanted {
		e.update(jid, func(c *store.Chat) { c.Favorite = true })
	}
}
