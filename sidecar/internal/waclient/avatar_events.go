package waclient

import (
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

// invalidatePictureEvent clears cached aliases too when LID and phone refer to
// the same person, so neither name can retain a revoked picture.
func (c *Client) invalidatePictureEvent(event any) {
	v, ok := event.(*events.Picture)
	if !ok || v.JID.IsEmpty() {
		return
	}
	raw := v.JID.ToNonAD()
	ids := map[types.JID]bool{raw: true}
	if c.syncer != nil {
		ids[c.syncer.Canonical(raw)] = true
		pn, lid := c.people(c.ctx, nil).ids(raw)
		if !pn.IsEmpty() {
			ids[pn] = true
		}
		if !lid.IsEmpty() {
			ids[lid] = true
		}
	}
	for jid := range ids {
		// Antes de avisar, invalida las descargas en vuelo de ese JID para que
		// ninguna escritura tardía resucite la foto retirada.
		c.invalidateAvatarDownloads(jid.String())
		c.emit("avatar_invalidate", map[string]any{"jid": jid.String()})
	}
}
