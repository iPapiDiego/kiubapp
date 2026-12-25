package sync

import (
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/store"
)

// businessName aplica el nombre de empresa verificada; Name ya respeta el orden
// agenda, nombre público, empresa.
func (e *Engine) businessName(v *events.BusinessName) {
	if name := store.CleanName(v.NewBusinessName); name != "" {
		e.update(v.JID, func(c *store.Chat) {
			var resolved string
			if e.Name != nil {
				resolved = e.Name(v.JID)
			}
			c.Name = store.FirstValidName(resolved, name)
		})
	}
}

// refreshQuotedName corrige, solo en la respuesta, un autor citado guardado como «.» o «~».
func (e *Engine) refreshQuotedName(m *store.Message) {
	q := m.Quoted
	if q == nil || q.SenderName == "" || store.PublicName(q.SenderName) != "" {
		return
	}
	jid, err := types.ParseJID(q.SenderJID)
	if err != nil || jid.IsEmpty() {
		return
	}
	quoted := *q
	quoted.SenderName = e.display(jid.ToNonAD())
	m.Quoted = &quoted
}
