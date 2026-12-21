package waclient

import (
	"context"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"time"
	"whatsapp-app/sidecar/internal/store"
)

// startRecovery rellena metadatos y solicita historia únicamente si hay anclas.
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
		if c.HistoryState() != "complete" {
			c.mu.Lock()
			request := !c.historyRequested
			c.historyRequested = true
			c.mu.Unlock()
			if request {
				c.requestHistory(ctx, cli)
			}
		}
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
			name = store.FirstValidName(info.FullName, info.FirstName, info.PushName)
		}
		settings, _ := cli.Store.ChatSettings.GetChatSettings(ctx, jid)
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
				settings, _ := cli.Store.ChatSettings.GetChatSettings(ctx, jid)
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
		settings, _ := cli.Store.ChatSettings.GetChatSettings(ctx, jid)
		c.reconcile(jid, group.Name, settings)
	}
}
func (c *Client) reconcile(jid types.JID, name string, settings types.LocalChatSettings) {
	name = store.CleanName(name)
	chat, err := c.chats.Update(jid.String(), func(chat *store.Chat) {
		current := store.CleanName(chat.Name)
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
			chat.Muted = settings.MutedUntil.After(time.Now())
		}
	})
	if err == nil && store.IsRealChat(chat) {
		c.emit("chat_upsert", map[string]any{"chat": chat})
	}
}

// Una petición recupera hasta 50 mensajes anteriores a una ancla existente.
func (c *Client) requestHistory(ctx context.Context, cli *whatsmeow.Client) {
	anchors, err := c.chats.HistoryAnchors(10)
	if err != nil {
		return
	}
	for _, anchor := range anchors {
		if ctx.Err() != nil {
			return
		}
		jid, err := types.ParseJID(anchor.ChatJID)
		if err != nil {
			continue
		}
		sender, _ := types.ParseJID(anchor.SenderJID)
		info := types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, Sender: sender, IsFromMe: anchor.FromMe, IsGroup: jid.Server == types.GroupServer}, ID: anchor.ID, Timestamp: time.Unix(anchor.Timestamp, 0)}
		_, _ = cli.SendPeerMessage(ctx, cli.BuildHistorySyncRequest(&info, 50))
		timer := time.NewTimer(250 * time.Millisecond)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}
}
func (c *Client) contactName(ctx context.Context, cli *whatsmeow.Client, jid types.JID) string {
	ids := []types.JID{jid}
	if jid.Server == types.HiddenUserServer {
		if pn, err := cli.Store.LIDs.GetPNForLID(ctx, jid); err == nil && !pn.IsEmpty() {
			ids = append(ids, pn)
		}
	} else if jid.Server == types.DefaultUserServer {
		if lid, err := cli.Store.LIDs.GetLIDForPN(ctx, jid); err == nil && !lid.IsEmpty() {
			ids = append(ids, lid)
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

// La agenda prevalece sobre el nombre público, incluso entre LID y PN.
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
		if name := store.CleanName(info.PushName); name != "" {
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
