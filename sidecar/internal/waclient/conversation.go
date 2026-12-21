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
	jid, err := types.ParseJID(a.ChatJID)
	if err != nil {
		return nil, err
	}
	jid = c.syncer.Canonical(jid)
	chat := jid.String()
	if cmd == "messages_list" {
		return c.chats.ListMessages(chat, *a.Limit, a.Before)
	}
	c.mu.Lock()
	current := c.client
	c.mu.Unlock()
	conn, ok := current.(*whatsmeowConnection)
	if !ok || !conn.client.IsConnected() {
		return nil, errors.New("unavailable")
	}
	ctx, cancel := context.WithTimeout(c.ctx, 25*time.Second)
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
		if jid.Server == types.DefaultUserServer || jid.Server == types.HiddenUserServer {
			err = conn.client.SendPresence(ctx, types.PresenceAvailable)
			if err == nil {
				err = conn.client.SubscribePresence(ctx, jid)
			}
		}
	case "mark_read":
		started := time.Now().Unix()
		err = c.markRead(ctx, conn.client, jid)
		if err == nil {
			var updated store.Chat
			updated, err = c.chats.Update(chat, func(c *store.Chat) {
				if c.Last == nil || c.Last.Timestamp <= started {
					c.Unread = 0
				}
			})
			if err == nil {
				c.emit("chat_upsert", map[string]any{"chat": updated})
			}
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
	if current, e := c.chats.GetMessage(jid.String(), id); e == nil && current.Status != nil && (*current.Status == "delivered" || *current.Status == "read") {
		result = *current.Status
		m = current
	}
	m.Status = &result
	if e := c.chats.PutMessage(m); e != nil {
		return nil, e
	}
	c.emit("message_upsert", map[string]any{"message": m})
	if err != nil {
		return nil, err
	}
	return map[string]any{"message": m}, nil
}

// BeginConversation mantiene las operaciones de red fuera del lector NDJSON.
func (c *Client) BeginConversation(cmd string, args protocol.Conversation, done func(any, error)) {
	c.wg.Add(1)
	go func() { defer c.wg.Done(); result, err := c.Conversation(cmd, args); done(result, err) }()
}

// markRead agrupa por remitente y limita cada lote para no bloquear el puente.
func (c *Client) markRead(ctx context.Context, cli *whatsmeow.Client, jid types.JID) error {
	type batch struct {
		sender types.JID
		ids    []types.MessageID
		latest time.Time
	}
	groups := map[string]*batch{}
	var before *string
	for {
		page, err := c.chats.ListMessages(jid.String(), 100, before)
		if err != nil {
			return err
		}
		for _, m := range page.Messages {
			if m.FromMe || m.SenderJID == "" {
				continue
			}
			sender, err := types.ParseJID(m.SenderJID)
			if err != nil {
				continue
			}
			g := groups[m.SenderJID]
			if g == nil {
				g = &batch{sender: sender}
				groups[m.SenderJID] = g
			}
			g.ids = append(g.ids, m.ID)
			t := time.Unix(m.Timestamp, 0)
			if t.After(g.latest) {
				g.latest = t
			}
		}
		if page.NextBefore == nil {
			break
		}
		before = page.NextBefore
	}
	for _, g := range groups {
		for len(g.ids) > 0 {
			n := len(g.ids)
			if n > 100 {
				n = 100
			}
			if err := cli.MarkRead(ctx, g.ids[:n], g.latest, jid, g.sender); err != nil {
				return err
			}
			g.ids = g.ids[n:]
		}
	}
	return nil
}
