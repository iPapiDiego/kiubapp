package waclient

import (
	"context"
	"sort"

	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/store"
)

type infoEntry struct {
	JID         string `json:"jid"`
	Name        string `json:"name"`
	DeliveredAt int64  `json:"delivered_at"`
	ReadAt      int64  `json:"read_at"`
	PlayedAt    int64  `json:"played_at"`
}

// firstAt conserva la hora más temprana distinta de cero.
func firstAt(a, b int64) int64 {
	if a == 0 || b != 0 && b < a {
		return b
	}
	return a
}

// messageInfo reúne los recibos de un mensaje propio, uniendo LID y número. Sin
// confirmaciones de lectura, en un chat de dos se oculta la hora de lectura
// (la reproducción de notas de voz y los grupos se muestran, como en WhatsApp).
func (c *Client) messageInfo(ctx context.Context, jid types.JID, m store.Message, readReceipts bool) (any, error) {
	if !m.FromMe || !delivered(m) || m.Kind == "deleted" || m.Kind == "call" {
		return nil, errNotAllowed
	}
	rows, err := c.chats.Receipts(jid.String(), m.ID)
	if err != nil {
		return nil, err
	}
	group := jid.Server == types.GroupServer
	hidden := !group && !readReceipts
	people := map[types.JID]*infoEntry{}
	cli := c.currentWA()
	for _, row := range rows {
		user, err := types.ParseJID(row.User)
		if err != nil {
			continue
		}
		user = c.syncer.Person(user)
		entry := people[user]
		if entry == nil {
			name := ""
			if cli != nil {
				name = c.contactName(ctx, cli, user)
			}
			entry = &infoEntry{JID: user.String(), Name: store.FirstValidName(name, c.syncer.FallbackName(user))}
			people[user] = entry
		}
		entry.DeliveredAt = firstAt(entry.DeliveredAt, row.DeliveredAt)
		entry.PlayedAt = firstAt(entry.PlayedAt, row.PlayedAt)
		if !hidden {
			entry.ReadAt = firstAt(entry.ReadAt, row.ReadAt)
		}
	}
	entries := make([]infoEntry, 0, len(people))
	for _, entry := range people {
		entries = append(entries, *entry)
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name < entries[j].Name })
	status := "sent"
	if m.Status != nil {
		status = *m.Status
	}
	return map[string]any{
		"sent_at": m.Timestamp, "status": status, "group": group, "voice": m.Kind == "voice",
		"read_hidden": hidden, "complete": m.Timestamp >= c.chats.ReceiptsSince(), "entries": entries,
	}, nil
}
