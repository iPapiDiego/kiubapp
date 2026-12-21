package waclient

import (
	"context"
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
func (c *Client) conversation(parent context.Context, cmd string, a protocol.Conversation) (any, error) {
	jid, err := types.ParseJID(a.ChatJID)
	if err != nil {
		return nil, err
	}
	if cmd == "messages_list" {
		return c.chats.ListMessages(jid.ToNonAD().String(), *a.Limit, a.Before)
	}
	jid = c.syncer.Canonical(jid)
	chat := jid.String()
	if cmd == "mark_read" {
		return c.markReadChat(parent, jid)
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
	case "subscribe_presence":
		// Solo suscribe: la disponibilidad propia se publica con set_presence.
		if jid.Server == types.DefaultUserServer || jid.Server == types.HiddenUserServer {
			err = conn.client.SubscribePresence(ctx, jid)
		}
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
	if old, err := c.chats.FindClient(*a.ClientID); err == nil {
		return map[string]any{"message": old}, nil
	}
	id := strings.ToUpper(strings.ReplaceAll(*a.ClientID, "-", ""))
	own := cli.Store.GetJID().ToNonAD()
	m := store.Message{ID: id, ChatJID: jid.String(), SenderJID: own.String(), SenderName: "Tú", FromMe: true, Timestamp: time.Now().Unix(), Kind: "text", Text: a.Text, Reactions: []store.Reaction{}, ClientID: *a.ClientID}
	pending := "pending"
	m.Status = &pending
	var body *waE2E.Message
	if a.ReplyTo != nil {
		quoted, err := c.chats.GetMessage(jid.String(), *a.ReplyTo)
		if err != nil {
			return nil, err
		}
		text := ""
		if quoted.Text != nil {
			text = *quoted.Text
		}
		body = &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String(*a.Text), ContextInfo: &waE2E.ContextInfo{StanzaID: proto.String(quoted.ID), Participant: proto.String(quoted.SenderJID), QuotedMessage: &waE2E.Message{Conversation: proto.String(text)}}}}
		m.Quoted = &store.Quoted{ID: quoted.ID, SenderName: quoted.SenderName, Preview: text}
		if len([]rune(m.Quoted.Preview)) > 120 {
			m.Quoted.Preview = string([]rune(m.Quoted.Preview)[:120])
		}
	} else {
		body = &waE2E.Message{Conversation: proto.String(*a.Text)}
	}
	if err := c.chats.PutMessage(m); err != nil {
		return nil, err
	}
	c.emit("message_upsert", map[string]any{"message": m})
	resp, err := cli.SendMessage(ctx, jid, body, whatsmeow.SendRequestExtra{ID: id, Timeout: 20 * time.Second})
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
func (c *Client) markReadChat(parent context.Context, jid types.JID) (any, error) {
	chat, err := c.chats.Get(jid.String())
	if err != nil || chat.Unread <= 0 {
		return map[string]any{}, nil
	}
	started := time.Now().Unix()
	batches, marked, exhausted, err := c.unreadBatches(jid, chat.Unread)
	if err != nil {
		return nil, err
	}
	if marked > 0 {
		c.mu.Lock()
		current := c.client
		c.mu.Unlock()
		conn, ok := current.(*whatsmeowConnection)
		if !ok || !conn.client.IsConnected() {
			return nil, errors.New("unavailable")
		}
		ctx, cancel := context.WithTimeout(parent, 25*time.Second)
		defer cancel()
		for _, g := range batches {
			for len(g.ids) > 0 {
				n := len(g.ids)
				if n > 100 {
					n = 100
				}
				if err := conn.client.MarkRead(ctx, g.ids[:n], g.latest, jid, g.sender); err != nil {
					return nil, err
				}
				g.ids = g.ids[n:]
			}
		}
	}
	updated, err := c.chats.Update(jid.String(), func(c *store.Chat) {
		c.Unread = remainingUnread(c.Unread, chat.Unread, marked, exhausted)
		c.LocalActivity = started
	})
	if err != nil {
		return nil, err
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

// unreadBatches selecciona como máximo `limit` mensajes entrantes, del más nuevo al más viejo.
func (c *Client) unreadBatches(jid types.JID, limit int) ([]*readBatch, int, bool, error) {
	if limit <= 0 {
		return nil, 0, true, nil
	}
	groups := map[string]*readBatch{}
	order := []string{}
	marked := 0
	exhausted := false
	var before *string
	for {
		page, err := c.chats.ListMessages(jid.String(), 100, before)
		if err != nil {
			return nil, 0, false, err
		}
		for i := len(page.Messages) - 1; i >= 0 && marked < limit; i-- {
			m := page.Messages[i]
			if m.FromMe || m.SenderJID == "" {
				continue
			}
			sender, err := types.ParseJID(m.SenderJID)
			if err != nil {
				continue
			}
			g := groups[m.SenderJID]
			if g == nil {
				g = &readBatch{sender: sender}
				groups[m.SenderJID] = g
				order = append(order, m.SenderJID)
			}
			g.ids = append(g.ids, m.ID)
			t := time.Unix(m.Timestamp, 0)
			if t.After(g.latest) {
				g.latest = t
			}
			marked++
		}
		if marked >= limit {
			break
		}
		if page.NextBefore == nil || (before != nil && *page.NextBefore == *before) {
			exhausted = true
			break
		}
		before = page.NextBefore
	}
	batches := make([]*readBatch, 0, len(order))
	for _, key := range order {
		batches = append(batches, groups[key])
	}
	return batches, marked, exhausted, nil
}
