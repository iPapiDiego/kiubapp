package waclient

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCompanionReg"
	"go.mau.fi/whatsmeow/proto/waE2E"
	wastore "go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

// configureHistoryDeviceProps pide el historial completo antes de crear el cliente
// y de generar cualquier QR o código; conserva el nombre visible del dispositivo.
func configureHistoryDeviceProps() {
	props := wastore.DeviceProps
	if props == nil {
		return
	}
	props.PlatformType = waCompanionReg.DeviceProps_DESKTOP.Enum()
	props.RequireFullSync = proto.Bool(true)
	if props.HistorySyncConfig == nil {
		props.HistorySyncConfig = &waCompanionReg.DeviceProps_HistorySyncConfig{}
	}
	cfg := props.HistorySyncConfig
	cfg.FullSyncDaysLimit = proto.Uint32(3650)
	cfg.FullSyncSizeMbLimit = proto.Uint32(10240)
	cfg.StorageQuotaMb = proto.Uint32(10240)
}

// fetchGroupInfo usa el contexto de operaciones para cancelarse al cerrar o cambiar de cuenta.
func (c *Client) fetchGroupInfo(jid types.JID) (*types.GroupInfo, error) {
	parent, finish, ok := c.startOperation()
	if !ok {
		return nil, context.Canceled
	}
	defer finish()
	cli := c.currentWA()
	if cli == nil || !cli.IsConnected() {
		return nil, context.Canceled
	}
	ctx, cancel := context.WithTimeout(parent, 10*time.Second)
	defer cancel()
	return cli.GetGroupInfo(ctx, jid)
}

type historyConnection interface {
	isConnected() bool
	sendPeerMessage(ctx context.Context, msg *waE2E.Message) error
	newsletterMessages(ctx context.Context, jid types.JID, before int, count int) ([]*types.NewsletterMessage, error)
}

func (w *whatsmeowConnection) isConnected() bool {
	return w.client != nil && w.client.IsConnected()
}

func (w *whatsmeowConnection) sendPeerMessage(ctx context.Context, msg *waE2E.Message) error {
	_, err := w.client.SendPeerMessage(ctx, msg)
	return err
}

func (w *whatsmeowConnection) newsletterMessages(ctx context.Context, jid types.JID, before int, count int) ([]*types.NewsletterMessage, error) {
	return w.client.GetNewsletterMessages(ctx, jid, &whatsmeow.GetNewsletterMessagesParams{Count: count, Before: before})
}

func (c *Client) historyConn() (historyConnection, bool) {
	c.mu.Lock()
	current := c.client
	c.mu.Unlock()
	conn, ok := current.(historyConnection)
	return conn, ok
}

// historySlots limita a dos las peticiones de historial al teléfono.
var historySlots = make(chan struct{}, 2)

// historyFlight comparte la misma petición/respuesta entre quien la inició y
// cualquier llamada posterior para el mismo chat.
type historyFlight struct {
	done   chan struct{}
	result OlderResult
	err    error
}

// phoneChatJID usa el identificador original guardado (p. ej. LID) o lo resuelve
// desde el número para pedir al teléfono con el identificador que conoce.
func (c *Client) phoneChatJID(chat types.JID, anchor store.Message) types.JID {
	if anchor.OriginalChatJID != "" {
		if parsed, err := types.ParseJID(anchor.OriginalChatJID); err == nil && !parsed.IsEmpty() {
			return parsed
		}
	}
	if chat.Server == types.DefaultUserServer && c.syncer.ResolveLID != nil {
		if lid := c.syncer.ResolveLID(chat); !lid.IsEmpty() {
			return lid
		}
	}
	return chat
}

func buildOlderRequest(target types.JID, anchor store.Message) *waE2E.Message {
	info := &types.MessageInfo{
		MessageSource: types.MessageSource{Chat: target, IsFromMe: anchor.FromMe},
		ID:            anchor.ID,
		Timestamp:     time.Unix(anchor.Timestamp, 0),
	}
	return (&whatsmeow.Client{}).BuildHistorySyncRequest(info, 50)
}

type OlderResult struct {
	Status     string          `json:"status"`
	Messages   []store.Message `json:"messages"`
	NextBefore *string         `json:"next_before"`
}

func olderResult(status string, page store.MessagePage) OlderResult {
	out := OlderResult{Status: status, Messages: page.Messages, NextBefore: page.NextBefore}
	if out.Messages == nil {
		out.Messages = []store.Message{}
	}
	return out
}

func emptyOlder(status string) OlderResult {
	return OlderResult{Status: status, Messages: []store.Message{}}
}

// messagesOlder pide mensajes anteriores de un chat. Solo se llama desde la orden
// del usuario: la app no pide historial al teléfono por su cuenta.
func (c *Client) messagesOlder(parent context.Context, raw types.JID) (any, error) {
	chatJID := c.syncer.Canonical(raw)
	chat := chatJID.String()
	anchor, err := c.chats.HistoryAnchor(chat)
	if errors.Is(err, sql.ErrNoRows) {
		return emptyOlder("no_anchor"), nil
	}
	if err != nil {
		return nil, err
	}
	timeout := c.olderTimeout
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	conn, ok := c.historyConn()
	if !ok || !conn.isConnected() {
		return emptyOlder("offline"), nil
	}
	c.historyMu.Lock()
	if existing := c.historyPending[chat]; existing != nil {
		c.historyMu.Unlock()
		select {
		case <-existing.done:
			return existing.result, existing.err
		case <-ctx.Done():
			if parent.Err() != nil {
				return nil, parent.Err()
			}
			return emptyOlder("timeout"), nil
		}
	}
	flight := &historyFlight{done: make(chan struct{})}
	if c.historyPending == nil {
		c.historyPending = map[string]*historyFlight{}
	}
	c.historyPending[chat] = flight
	c.historyMu.Unlock()
	finished := false
	finish := func(res OlderResult, err error) (any, error) {
		if !finished {
			finished = true
			flight.result = res
			flight.err = err
			c.historyMu.Lock()
			if c.historyPending[chat] == flight {
				delete(c.historyPending, chat)
			}
			close(flight.done)
			c.historyMu.Unlock()
		}
		return res, err
	}
	select {
	case historySlots <- struct{}{}:
	case <-ctx.Done():
		if parent.Err() != nil {
			return finish(OlderResult{}, parent.Err())
		}
		return finish(emptyOlder("timeout"), nil)
	}
	defer func() { <-historySlots }()
	if !conn.isConnected() {
		return finish(emptyOlder("offline"), nil)
	}
	if chatJID.Server == types.NewsletterServer {
		res, chErr := c.olderChannel(parent, ctx, conn, chatJID, anchor)
		if older, ok := res.(OlderResult); ok {
			return finish(older, chErr)
		}
		return finish(OlderResult{}, chErr)
	}
	notify, cancelWait := c.syncer.ExpectOnDemand(chat)
	defer cancelWait()
	target := c.phoneChatJID(chatJID, anchor)
	if err = conn.sendPeerMessage(ctx, buildOlderRequest(target, anchor)); err != nil {
		if parent.Err() != nil {
			return finish(OlderResult{}, parent.Err())
		}
		if !conn.isConnected() {
			return finish(emptyOlder("offline"), nil)
		}
		return finish(emptyOlder("timeout"), nil)
	}
	select {
	case <-notify:
	case <-ctx.Done():
		if parent.Err() != nil {
			return finish(OlderResult{}, parent.Err())
		}
		return finish(emptyOlder("timeout"), nil)
	}
	page, err := c.chats.OlderPage(chat, anchor, 50)
	if err != nil {
		return finish(OlderResult{}, err)
	}
	if len(page.Messages) == 0 {
		return finish(olderResult("empty", page), nil)
	}
	return finish(olderResult("ok", page), nil)
}

// olderChannel trae mensajes anteriores del canal desde los servidores de WhatsApp.
func (c *Client) olderChannel(parent, ctx context.Context, conn historyConnection, jid types.JID, anchor store.Message) (any, error) {
	before := anchor.ServerID
	msgs, err := conn.newsletterMessages(ctx, jid, before, 50)
	if err != nil {
		if parent.Err() != nil {
			return nil, parent.Err()
		}
		if !conn.isConnected() {
			return emptyOlder("offline"), nil
		}
		return emptyOlder("timeout"), nil
	}
	if len(msgs) > 0 {
		if _, err = c.syncer.ImportNewsletterMessages(jid, msgs); err != nil {
			return nil, err
		}
	}
	page, err := c.chats.OlderPage(jid.String(), anchor, 50)
	if err != nil {
		return nil, err
	}
	if len(page.Messages) == 0 {
		return olderResult("empty", page), nil
	}
	return olderResult("ok", page), nil
}
