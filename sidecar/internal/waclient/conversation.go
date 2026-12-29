package waclient

import (
	"context"
	"database/sql"
	"errors"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"strings"
	"time"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

// Conversation ejecuta órdenes validadas sin registrar sus contenidos.
func (c *Client) Conversation(cmd string, a protocol.Conversation) (any, error) {
	parent, finish, ok := c.startOperation()
	if !ok {
		return nil, errors.New("operation unavailable")
	}
	defer finish()
	return c.conversation(parent, cmd, a)
}

// named pone al día los nombres de respaldo de una página sin reescribir la base.
func (c *Client) named(page store.MessagePage, err error) (any, error) {
	if err == nil {
		c.syncer.RefreshSenderNames(page.Messages)
	}
	return page, err
}

func (c *Client) conversation(parent context.Context, cmd string, a protocol.Conversation) (any, error) {
	jid, err := types.ParseJID(a.ChatJID)
	if err != nil {
		return nil, err
	}
	if cmd == "messages_list" {
		return c.named(c.chats.ListMessages(jid.ToNonAD().String(), *a.Limit, a.Before))
	}
	if cmd == "messages_search" {
		return c.chats.SearchMessages(jid.ToNonAD().String(), *a.Text, *a.Limit, a.Before)
	}
	if cmd == "messages_around" {
		return c.named(c.chats.MessagesAround(jid.ToNonAD().String(), *a.MessageID, *a.Limit))
	}
	if cmd == "messages_older" {
		older, err := c.messagesOlder(parent, jid)
		if result, ok := older.(OlderResult); ok {
			c.syncer.RefreshSenderNames(result.Messages)
		}
		return older, err
	}
	jid = c.syncer.Canonical(jid)
	chat := jid.String()
	if cmd == "mark_read" {
		return c.markReadChat(parent, jid, a.ReadReceipts)
	}
	if cmd == "attachment_lookup" {
		return c.lookupAttachment(chat, *a.ClientID)
	}
	if cmd == "discard_failed" {
		return c.discardFailed(chat, *a.ClientID)
	}
	if cmd == "react" {
		m, e := c.chats.GetMessage(chat, *a.MessageID)
		if e != nil || m.Kind == "system" || m.Kind == "waiting" {
			return nil, errNotAllowed
		}
	}
	// Antes de exigir conexión: el chat elegido se recuerda para suscribirlo después.
	// Solo suscribe; la disponibilidad propia se publica con set_presence.
	if cmd == "subscribe_presence" {
		if err := c.watchPresence(parent, jid); err != nil {
			return nil, err
		}
		return map[string]any{}, nil
	}
	c.mu.Lock()
	current := c.client
	c.mu.Unlock()
	conn, ok := current.(*whatsmeowConnection)
	if !ok || !conn.client.IsConnected() {
		return nil, errors.New("unavailable")
	}
	ctx, cancel := context.WithTimeout(parent, 25*time.Second)
	defer cancel()
	switch cmd {
	case "send_text":
		return c.sendText(ctx, conn.client, jid, a)
	case "set_typing":
		state := types.ChatPresencePaused
		if *a.Typing {
			state = types.ChatPresenceComposing
		}
		err = conn.client.SendChatPresence(ctx, jid, state, types.ChatPresenceMediaText)
	case "react":
		m, e := c.chats.GetMessage(chat, *a.MessageID)
		if e != nil {
			return nil, e
		}
		sender, e := types.ParseJID(m.SenderJID)
		if e != nil {
			return nil, e
		}
		_, err = conn.client.SendMessage(ctx, jid, conn.client.BuildReaction(jid, sender, m.ID, *a.Emoji))
		if err == nil {
			actor := conn.client.Store.GetJID().ToNonAD().String()
			if reactions, e := c.chats.React(chat, m.ID, actor, *a.Emoji, true); e == nil {
				c.emit("reaction", map[string]any{"chat_jid": chat, "message_id": m.ID, "reactions": reactions})
			}
		}
	default:
		return nil, errors.New("unknown command")
	}
	if err != nil {
		return nil, err
	}
	return map[string]any{}, nil
}
func (c *Client) sendText(ctx context.Context, cli *whatsmeow.Client, jid types.JID, a protocol.Conversation) (any, error) {
	return c.withTextFlight(ctx, *a.ClientID, func() (any, error) {
		return c.sendTextOnce(ctx, jid, cli.Store.GetJID().ToNonAD(), a, cli.SendMessage)
	})
}

func (c *Client) sendTextOnce(ctx context.Context, jid, own types.JID, a protocol.Conversation, send func(context.Context, types.JID, *waE2E.Message, ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error)) (any, error) {
	id := strings.ToUpper(strings.ReplaceAll(*a.ClientID, "-", ""))
	m := store.Message{ID: id, ChatJID: jid.String(), SenderJID: own.String(), SenderName: "Tú", FromMe: true, Timestamp: time.Now().Unix(), Kind: "text", Text: a.Text, Reactions: []store.Reaction{}, ClientID: *a.ClientID}
	pending := "pending"
	m.Status = &pending
	body := &waE2E.Message{Conversation: proto.String(*a.Text)}
	old, findErr := c.chats.FindClient(*a.ClientID)
	if findErr == nil {
		if old.ChatJID != jid.String() || old.ID != id || old.Kind != "text" || old.Text == nil {
			return nil, errors.New("client id does not match message")
		}
		if old.Status == nil || *old.Status != "failed" {
			return map[string]any{"message": old}, nil
		}
		m = old
		if len(old.RetryPayload) > 0 {
			if err := proto.Unmarshal(old.RetryPayload, body); err != nil {
				return nil, err
			}
		} else {
			body = &waE2E.Message{Conversation: proto.String(*old.Text)}
			a.ReplyTo = nil
			if old.Quoted != nil {
				a.ReplyTo = &old.Quoted.ID
			}
		}
	} else if !errors.Is(findErr, sql.ErrNoRows) {
		return nil, findErr
	}
	if findErr != nil && a.LinkPreviewToken != nil {
		if preview, ok := c.linkPreviews.Get(*a.LinkPreviewToken, *a.Text); ok {
			body = previewBody(*a.Text, preview)
			m.Link = previewStore(preview)
		}
	}
	if a.ReplyTo != nil && len(m.RetryPayload) == 0 {
		var ctxInfo *waE2E.ContextInfo
		var local *store.Quoted
		if a.ReplyChatJID != nil {
			var err error
			if ctxInfo, local, err = c.privateQuote(jid, a); err != nil {
				return nil, err
			}
		} else {
			ctxInfo, local = c.loadQuotedContext(jid.String(), *a.ReplyTo)
		}
		if ctxInfo != nil && local != nil {
			if body.GetExtendedTextMessage() == nil {
				body = &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String(*m.Text)}}
			}
			attachQuotedContext(body, ctxInfo)
			m.Quoted = local
		} else if findErr == nil && old.Quoted != nil {
			return nil, errors.New("original quote unavailable for retry")
		}
	}
	// En un envío nuevo (o uno antiguo sin cuerpo guardado) se añaden las menciones
	// al mismo ContextInfo; en un reintento con cuerpo, ese cuerpo ya las conserva.
	if len(a.Mentions) > 0 && len(m.RetryPayload) == 0 {
		body = withMentions(body, a.Mentions)
	}
	if info := body.GetExtendedTextMessage().GetContextInfo(); info != nil && len(info.GetMentionedJID()) > 0 {
		m.Mentions = append([]string(nil), info.GetMentionedJID()...)
	} else {
		m.Mentions = nil
	}
	if findErr == nil {
		var claimed bool
		var err error
		m, claimed, err = c.chats.BeginTextRetry(jid.String(), id)
		if err != nil {
			return nil, err
		}
		if !claimed {
			return map[string]any{"message": m}, nil
		}
	} else {
		var err error
		m.RetryPayload, err = proto.Marshal(body)
		if err != nil {
			return nil, err
		}
		thumbSaved := false
		if m.Link != nil && m.Link.HasThumb {
			thumb := &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{JPEGThumbnail: body.GetExtendedTextMessage().GetJPEGThumbnail()}}
			if c.chats.SaveMedia(m.ChatJID, m.ID, thumb) != nil {
				m.Link.HasThumb = false
			} else {
				thumbSaved = true
			}
		}
		if err := c.chats.PutMessage(m); err != nil {
			if thumbSaved {
				_ = c.chats.DeleteMedia(m.ChatJID, m.ID)
			}
			return nil, err
		}
	}
	c.emit("message_upsert", map[string]any{"message": m})
	c.chats.AdoptLast(m, c.emitRow)
	resp, err := send(ctx, jid, body, whatsmeow.SendRequestExtra{ID: id, Timeout: 20 * time.Second})
	result := "sent"
	if err != nil {
		result = "failed"
	} else if !resp.Timestamp.IsZero() {
		m.Timestamp = resp.Timestamp.Unix()
	}
	m, updateErr := c.chats.UpdateMessageStatus(jid.String(), id, result)
	if updateErr != nil {
		return nil, updateErr
	}
	c.emit("message_upsert", map[string]any{"message": m})
	c.chats.SyncLast(jid.String(), id, "", c.emitRow)
	if err != nil {
		return nil, err
	}
	return map[string]any{"message": m}, nil
}

// BeginConversation mantiene las operaciones de red fuera del lector NDJSON.
func (c *Client) BeginConversation(cmd string, args protocol.Conversation, done func(any, error)) {
	ctx, finish, ok := c.startOperation()
	if !ok {
		done(nil, errors.New("operation unavailable"))
		return
	}
	go func() { defer finish(); result, err := c.conversation(ctx, cmd, args); done(result, err) }()
}

type readBatch struct {
	sender types.JID
	ids    []types.MessageID
	latest time.Time
}

// markReadChat envía recibos solo de los mensajes entrantes no leídos más recientes.
func (c *Client) markReadChat(parent context.Context, jid types.JID, readReceipts *bool) (any, error) {
	chat, err := c.chats.Get(jid.String())
	if err != nil || chat.Unread <= 0 {
		return map[string]any{}, nil
	}
	started := time.Now().Unix()
	sel, err := c.selectUnread(jid, chat.Unread)
	if err != nil {
		return nil, err
	}
	if len(sel.batches) > 0 {
		c.mu.Lock()
		current := c.client
		c.mu.Unlock()
		conn, ok := current.(receiptConnection)
		if !ok || !conn.isConnected() {
			return nil, errors.New("unavailable")
		}
		ctx, cancel := context.WithTimeout(parent, 25*time.Second)
		defer cancel()
		if err := sendReadBatches(ctx, conn.markRead, sel.batches, jid, readReceipts); err != nil {
			return nil, err
		}
		var ids []string
		for _, batch := range sel.batches {
			ids = append(ids, batch.ids...)
		}
		// Los pendientes se quitan solo después de enviar su recibo.
		if err := c.chats.DeletePendingReceipts(jid.String(), ids); err != nil {
			return nil, err
		}
	}
	if len(sel.waited) > 0 {
		if err := c.chats.RecordPendingReceipts(jid.String(), sel.waited); err != nil {
			return nil, err
		}
	}
	updated, err := c.chats.Update(jid.String(), func(c *store.Chat) {
		c.Unread = remainingUnread(c.Unread, chat.Unread, sel.marked, sel.exhausted)
		c.LocalActivity = started
	})
	if err != nil {
		return nil, err
	}
	var ids []string
	for _, batch := range sel.batches {
		ids = append(ids, batch.ids...)
	}
	if next, changed, e := c.chats.AdvanceReadIDs(jid.String(), ids); e == nil && changed {
		updated = next
	}
	c.emit("chat_upsert", map[string]any{"chat": updated})
	return map[string]any{}, nil
}

// remainingUnread conserves unread messages that arrived after the snapshot.
func remainingUnread(current, snapshot, marked int, exhausted bool) int {
	if exhausted {
		marked = snapshot
	}
	current -= marked
	if current < 0 {
		return 0
	}
	return current
}

type unreadSelection struct {
	batches   []*readBatch
	marked    int
	exhausted bool
	waited    []string
}

// unreadBatches selecciona como máximo `limit` mensajes entrantes, del más nuevo al más viejo.
func (c *Client) unreadBatches(jid types.JID, limit int) ([]*readBatch, int, bool, error) {
	sel, err := c.selectUnread(jid, limit)
	return sel.batches, sel.marked, sel.exhausted, err
}

// selectUnread incluye primero los recibos pendientes ya resueltos y separa las esperas.
func (c *Client) selectUnread(jid types.JID, limit int) (unreadSelection, error) {
	var sel unreadSelection
	if limit <= 0 {
		sel.exhausted = true
		return sel, nil
	}
	groups := map[string]*readBatch{}
	order := []string{}
	seen := map[string]bool{}
	addMessage := func(m store.Message, senderJID string, sender types.JID) {
		seen[m.ID] = true
		g := groups[senderJID]
		if g == nil {
			g = &readBatch{sender: sender}
			groups[senderJID] = g
			order = append(order, senderJID)
		}
		g.ids = append(g.ids, types.MessageID(m.ID))
		t := time.Unix(m.Timestamp, 0)
		if t.After(g.latest) {
			g.latest = t
		}
		sel.marked++
	}
	pending, err := c.chats.PendingReceipts(jid.String())
	if err != nil {
		return sel, err
	}
	for _, id := range pending {
		if seen[id] {
			continue
		}
		m, getErr := c.chats.GetMessage(jid.String(), id)
		if getErr != nil || m.Kind == "waiting" || !store.CountsUnread(m) || m.SenderJID == "" {
			continue
		}
		sender, parseErr := types.ParseJID(m.SenderJID)
		if parseErr != nil {
			continue
		}
		addMessage(m, m.SenderJID, sender)
	}
	var before *string
	for sel.marked < limit {
		page, err := c.chats.ListMessages(jid.String(), 100, before)
		if err != nil {
			return sel, err
		}
		for i := len(page.Messages) - 1; i >= 0 && sel.marked < limit; i-- {
			m := page.Messages[i]
			if !store.CountsUnread(m) || seen[m.ID] {
				continue
			}
			if m.Kind == "waiting" {
				seen[m.ID] = true
				sel.waited = append(sel.waited, m.ID)
				sel.marked++
				continue
			}
			if m.SenderJID == "" {
				continue
			}
			sender, parseErr := types.ParseJID(m.SenderJID)
			if parseErr != nil {
				continue
			}
			addMessage(m, m.SenderJID, sender)
		}
		if sel.marked >= limit {
			break
		}
		if page.NextBefore == nil || (before != nil && *page.NextBefore == *before) {
			sel.exhausted = true
			break
		}
		before = page.NextBefore
	}
	sel.batches = make([]*readBatch, 0, len(order))
	for _, key := range order {
		sel.batches = append(sel.batches, groups[key])
	}
	return sel, nil
}
