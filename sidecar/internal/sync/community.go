package sync

import (
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/store"
)

func (e *Engine) ownJID() types.JID {
	if e.OwnJID == nil {
		return types.JID{}
	}
	return e.OwnJID().ToNonAD()
}

func hasJID(list []types.JID, target types.JID) bool {
	if target.IsEmpty() {
		return false
	}
	for _, jid := range list {
		if jid.ToNonAD() == target {
			return true
		}
	}
	return false
}

// groupInfo aplica enlaces, desenlaces y salidas de comunidad en el almacén.
func (e *Engine) groupInfo(v *events.GroupInfo) {
	jid := e.Canonical(v.JID)
	if jid.IsEmpty() {
		return
	}
	// La interfaz tira la información que tenga en caché de este grupo.
	e.Emit("group_changed", map[string]any{"jid": jid.String()})
	if v.Link != nil {
		e.linkCommunity(jid, v.Link)
	}
	if v.Unlink != nil {
		e.unlinkCommunity(jid, v.Unlink)
	}
	own := e.ownJID()
	if !own.IsEmpty() && hasJID(v.Join, own) {
		e.refreshJoinedGroup(jid)
	}
	if !own.IsEmpty() && hasJID(v.Leave, own) {
		e.leaveGroup(jid)
	}
}

func (e *Engine) markCommunity(jid types.JID) {
	if jid.IsEmpty() {
		return
	}
	e.update(jid, func(c *store.Chat) {
		c.IsCommunity = true
		c.CommunityJID = ""
		c.IsAnnouncement = false
	})
}

func (e *Engine) linkCommunity(jid types.JID, link *types.GroupLinkChange) {
	target := e.Canonical(link.Group.JID)
	switch link.Type {
	case types.GroupLinkChangeTypeSub:
		// jid es la comunidad padre; el grupo enlazado es el subgrupo.
		e.markCommunity(jid)
		if target.IsEmpty() {
			return
		}
		e.update(target, func(c *store.Chat) {
			if name := store.CleanName(link.Group.Name); name != "" &&
				(c.Name == "" || c.Name == c.JID || store.IsFallbackName(c.Name)) {
				c.Name = name
			}
			store.ApplyGroupInfo(c, jid, false, link.Group.IsDefaultSubGroup)
		})
	case types.GroupLinkChangeTypeParent:
		// jid es el subgrupo; el grupo enlazado es la comunidad padre.
		e.markCommunity(target)
		if target.IsEmpty() {
			return
		}
		e.update(jid, func(c *store.Chat) {
			store.ApplyGroupInfo(c, target, false, link.Group.IsDefaultSubGroup)
		})
	}
}

func (e *Engine) clearCommunity(jid types.JID) {
	if jid.IsEmpty() {
		return
	}
	if _, err := e.Store.Get(jid.String()); err != nil {
		return
	}
	e.update(jid, func(c *store.Chat) {
		c.CommunityJID = ""
		c.IsAnnouncement = false
	})
}

func (e *Engine) unlinkCommunity(jid types.JID, unlink *types.GroupLinkChange) {
	target := e.Canonical(unlink.Group.JID)
	switch unlink.Type {
	case types.GroupLinkChangeTypeSub:
		// jid es la comunidad padre; se desenlaza el subgrupo target.
		e.clearCommunity(target)
	case types.GroupLinkChangeTypeParent:
		// jid es el subgrupo; se desenlaza de la comunidad target.
		e.clearCommunity(jid)
	default:
		e.clearCommunity(jid)
		e.clearCommunity(target)
	}
}

// leaveGroup devuelve el grupo (o comunidad) a grupo normal al salir de él.
func (e *Engine) leaveGroup(jid types.JID) {
	stored, err := e.Store.Get(jid.String())
	if err != nil {
		return
	}
	if stored.IsCommunity {
		e.update(jid, func(c *store.Chat) {
			c.IsCommunity = false
			c.CommunityJID = ""
			c.IsAnnouncement = false
		})
		detached, detachErr := e.Store.DetachCommunityGroups(jid.String())
		if detachErr == nil {
			for _, chat := range detached {
				e.Emit("chat_upsert", map[string]any{"chat": chat})
			}
		}
		return
	}
	if stored.CommunityJID != "" || stored.IsAnnouncement {
		e.clearCommunity(jid)
	}
}

// refreshJoinedGroup pide los metadatos del grupo recién unido para clasificarlo.
func (e *Engine) refreshJoinedGroup(jid types.JID) {
	if e.FetchGroup == nil {
		return
	}
	go func() {
		info, err := e.FetchGroup(jid)
		if err != nil || info == nil {
			return
		}
		parent := e.Canonical(info.LinkedParentJID)
		e.update(jid, func(c *store.Chat) {
			if name := store.CleanName(info.Name); name != "" {
				c.Name = name
			}
			store.ApplyGroupInfo(c, parent, info.IsParent, info.IsDefaultSubGroup)
		})
	}()
}
