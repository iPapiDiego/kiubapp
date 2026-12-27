package waclient

import (
	"context"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"time"
	"whatsapp-app/sidecar/internal/store"
)

// startRecovery rellena metadatos al conectar; no pide historial al teléfono.
func (c *Client) startRecovery() {
	parent, finish, ok := c.startOperation()
	if !ok {
		return
	}
	c.mu.Lock()
	if c.recoveryRunning || c.closing {
		c.mu.Unlock()
		finish()
		return
	}
	c.recoveryRunning = true
	c.mu.Unlock()
	go func() {
		defer finish()
		defer func() { c.mu.Lock(); c.recoveryRunning = false; c.mu.Unlock() }()
		cli := c.currentWA()
		if cli == nil {
			return
		}
		ctx, cancel := context.WithTimeout(parent, 45*time.Second)
		defer cancel()
		c.reconcileLIDs(ctx)
		groupsCtx, stop := context.WithTimeout(ctx, 10*time.Second)
		c.reconcileGroups(groupsCtx, cli)
		stop()
		c.reconcileContacts(ctx, cli)
		c.mu.Lock()
		newsletters := !c.newslettersRequested
		if newsletters {
			c.newslettersRequested = true
		}
		c.mu.Unlock()
		if newsletters {
			newsCtx, stopNews := context.WithTimeout(ctx, 10*time.Second)
			c.reconcileNewsletters(newsCtx, cli)
			stopNews()
		}
		c.startNameLookup()
	}()
}

// reconcileNewsletters consulta una sola vez los nombres reales de los canales suscritos.
func (c *Client) reconcileNewsletters(ctx context.Context, cli *whatsmeow.Client) {
	newsletters, err := cli.GetSubscribedNewsletters(ctx)
	if err != nil {
		return
	}
	for _, meta := range newsletters {
		if ctx.Err() != nil {
			return
		}
		if meta == nil {
			continue
		}
		jid := meta.ID.ToNonAD()
		if jid.IsEmpty() || jid.Server != types.NewsletterServer {
			continue
		}
		name := store.CleanName(meta.ThreadMeta.Name.Text)
		c.reconcile(jid, name, types.LocalChatSettings{})
	}
}
func (c *Client) reconcileContacts(ctx context.Context, cli *whatsmeow.Client) {
	if cli == nil || cli.Store == nil || cli.Store.Contacts == nil {
		return
	}
	contacts, err := cli.Store.Contacts.GetAllContacts(ctx)
	if err != nil {
		return
	}
	own := cli.Store.GetJID().ToNonAD()
	for jid, info := range contacts {
		if ctx.Err() != nil {
			return
		}
		jid = jid.ToNonAD()
		if jid == own || jid.User == "" || (jid.Server != types.DefaultUserServer && jid.Server != types.HiddenUserServer) {
			continue
		}
		jid = c.syncer.Canonical(jid)
		name := c.contactName(ctx, cli, jid)
		if name == "" {
			name = store.FirstValidName(info.FullName, info.FirstName, store.PublicName(info.PushName), info.BusinessName)
		}
		settings := chatSettings(ctx, cli.Store, jid)
		c.reconcile(jid, name, settings)
	}
	for _, archived := range []bool{false, true} {
		q := store.Query{Filter: "all", Archived: archived, Limit: 200}
		for {
			page, err := c.chats.List(q)
			if err != nil {
				return
			}
			for _, chat := range page.Chats {
				jid, err := types.ParseJID(chat.JID)
				if err != nil || jid.User == "" || (jid.Server != types.DefaultUserServer && jid.Server != types.HiddenUserServer) {
					continue
				}
				jid = c.syncer.Canonical(jid)
				name := c.contactName(ctx, cli, jid)
				settings := chatSettings(ctx, cli.Store, jid)
				c.reconcile(jid, name, settings)
			}
			if page.NextCursor == nil {
				break
			}
			q.Cursor = page.NextCursor
		}
	}
}
func (c *Client) reconcileGroups(ctx context.Context, cli *whatsmeow.Client) {
	groups, err := cli.GetJoinedGroups(ctx)
	if err != nil {
		return
	}
	for _, group := range groups {
		if ctx.Err() != nil {
			return
		}
		jid := group.JID.ToNonAD()
		if jid.Server != types.GroupServer || jid.User == "" {
			continue
		}
		settings := chatSettings(ctx, cli.Store, jid)
		c.reconcileWith(jid, group.Name, settings, func(chat *store.Chat) {
			parent := group.LinkedParentJID.ToNonAD()
			store.ApplyGroupInfo(chat, parent, group.IsParent, group.IsDefaultSubGroup)
		})
	}
}
func (c *Client) reconcile(jid types.JID, name string, settings types.LocalChatSettings) {
	c.reconcileWith(jid, name, settings, nil)
}
func (c *Client) reconcileWith(jid types.JID, name string, settings types.LocalChatSettings, apply func(*store.Chat)) {
	name = store.CleanName(name)
	chat, err := c.chats.Update(jid.String(), func(chat *store.Chat) {
		current := store.CleanName(chat.Name)
		if jid.Server == types.DefaultUserServer || jid.Server == types.HiddenUserServer {
			current = store.PublicName(current) // un «.» guardado se corrige
		}
		if name != "" {
			chat.Name = name
		} else if current == "" || chat.Name == chat.JID || store.IsFallbackName(current) {
			chat.Name = c.syncer.FallbackName(jid)
		} else {
			chat.Name = current
		}
		if settings.Found {
			chat.Pinned = settings.Pinned
			chat.Archived = settings.Archived
			chat.SetMute(settings.MutedUntil.After(time.Now()), settings.MutedUntil.Unix())
		}
		if apply != nil {
			apply(chat)
		}
	})
	if err == nil && chat.Kind == "direct" {
		_ = c.chats.RenameSymbolCalls(chat.JID, chat.Name)
	}
	if err == nil && store.IsRealChat(chat) {
		c.emit("chat_upsert", map[string]any{"chat": chat})
	}
}

func (c *Client) contactName(ctx context.Context, cli *whatsmeow.Client, jid types.JID) string {
	if cli == nil || cli.Store == nil || cli.Store.ID == nil || cli.Store.Contacts == nil {
		return ""
	}
	ids := []types.JID{jid}
	if cli.Store.LIDs != nil {
		if jid.Server == types.HiddenUserServer {
			if pn, err := cli.Store.LIDs.GetPNForLID(ctx, jid); err == nil && !pn.IsEmpty() {
				ids = append(ids, pn)
			}
		} else if jid.Server == types.DefaultUserServer {
			if lid, err := cli.Store.LIDs.GetLIDForPN(ctx, jid); err == nil && !lid.IsEmpty() {
				ids = append(ids, lid)
			}
		}
	}
	var infos []types.ContactInfo
	for _, id := range ids {
		info, err := cli.Store.Contacts.GetContact(ctx, id)
		if err == nil {
			infos = append(infos, info)
		}
	}
	return preferredContactName(infos)
}

// Orden, incluso entre LID y PN: agenda, nombre público válido, empresa verificada.
func preferredContactName(infos []types.ContactInfo) string {
	for _, info := range infos {
		if name := store.CleanName(info.FullName); name != "" {
			return name
		}
	}
	for _, info := range infos {
		if name := store.CleanName(info.FirstName); name != "" {
			return name
		}
	}
	for _, info := range infos {
		if name := store.PublicName(info.PushName); name != "" {
			return name
		}
	}
	for _, info := range infos {
		if name := store.CleanName(info.BusinessName); name != "" {
			return name
		}
	}
	return ""
}

// reconcileLIDs merges previously persisted aliases once per connection, away from reads.
func (c *Client) reconcileLIDs(ctx context.Context) {
	ids, err := c.chats.LIDChats()
	if err != nil {
		return
	}
	for _, id := range ids {
		if ctx.Err() != nil {
			return
		}
		if jid, err := types.ParseJID(id); err == nil {
			c.syncer.Canonical(jid)
		}
	}
}

// startLocalLIDRecovery also resolves known aliases when the device is offline.
func (c *Client) startLocalLIDRecovery() {
	if c.chats == nil || c.syncer == nil {
		return
	}
	ctx, finish, ok := c.startOperation()
	if !ok {
		return
	}
	go func() { defer finish(); c.reconcileLIDs(ctx) }()
}
