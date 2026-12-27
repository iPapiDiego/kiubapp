package waclient

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

// ErrInvalidArgs marca argumentos coherentes con el protocolo pero inválidos
// para el estado local (p. ej. opciones fuera de rango o encuesta inexistente).
var ErrInvalidArgs = errors.New("invalid arguments")

const (
	richUploadTimeout = 3 * time.Minute
	richSendTimeout   = 25 * time.Second
)

func richTimeoutForKind(kind string) time.Duration {
	if kind == "sticker" {
		return richUploadTimeout
	}
	return richSendTimeout
}

// shouldMarkFailed distingue el plazo vencido (la fila queda fallida y se puede
// reintentar) de la cancelación de la cuenta (no se escribe nada más).
func shouldMarkFailed(ctx context.Context) bool {
	err := ctx.Err()
	return err == nil || errors.Is(err, context.DeadlineExceeded)
}

// BeginSend atiende los envíos ricos y la biblioteca de stickers fuera del lector NDJSON.
func (c *Client) BeginSend(cmd string, a protocol.SendArgs, done func(any, error)) {
	ctx, finish, ok := c.startOperation()
	if !ok {
		done(nil, errors.New("operation unavailable"))
		return
	}
	go func() {
		defer finish()
		done(c.richOperation(ctx, cmd, a))
	}()
}

func (c *Client) richOperation(ctx context.Context, cmd string, a protocol.SendArgs) (any, error) {
	switch cmd {
	case "contacts_preview":
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return c.previewContacts(ctx, a.JIDs)
	case "sticker_list":
		return c.stickerList()
	case "sticker_open":
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return c.stickerOpen(*a.StickerID)
	case "sticker_import":
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		st, err := c.importSticker(*a.Path)
		if err != nil {
			return nil, err
		}
		return map[string]any{"sticker": st}, nil
	case "sticker_set_saved":
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return c.stickerSetSaved(*a.StickerID, *a.Saved)
	}
	jid, err := types.ParseJID(a.ChatJID)
	if err != nil {
		return nil, ErrInvalidArgs
	}
	jid = c.syncer.Canonical(jid).ToNonAD()
	if jid.Server == types.NewsletterServer || jid.Server == types.BroadcastServer {
		return nil, ErrInvalidArgs
	}
	switch cmd {
	case "send_poll", "send_location", "send_contacts", "send_sticker":
		return c.sendRich(ctx, cmd, jid, a, c.richNet())
	case "retry_message":
		return c.retryOutgoing(ctx, jid, *a.ClientID, c.richNet())
	case "vote_poll":
		return c.votePoll(ctx, jid, a)
	case "sticker_save_message":
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return c.stickerSaveMessage(ctx, jid, *a.MessageID)
	}
	return nil, ErrInvalidArgs
}

func (c *Client) richNet() *mediaNet {
	cli := c.currentWA()
	if cli == nil || !cli.IsConnected() || cli.Store == nil {
		return nil
	}
	return &mediaNet{own: cli.Store.GetJID().ToNonAD(), upload: cli.Upload, send: cli.SendMessage}
}

func richKind(cmd string) string {
	switch cmd {
	case "send_poll":
		return "poll"
	case "send_location":
		return "location"
	case "send_contacts":
		return "contact"
	case "send_sticker":
		return "sticker"
	}
	return ""
}

func sendOutgoingQuote(body *waE2E.Message, ctx *waE2E.ContextInfo) bool {
	if body == nil || ctx == nil {
		return false
	}
	switch {
	case body.GetPollCreationMessageV3() != nil:
		body.PollCreationMessageV3.ContextInfo = ctx
	case body.GetPollCreationMessage() != nil:
		body.PollCreationMessage.ContextInfo = ctx
	case body.GetLocationMessage() != nil:
		body.LocationMessage.ContextInfo = ctx
	case body.GetContactMessage() != nil:
		body.ContactMessage.ContextInfo = ctx
	case body.GetContactsArrayMessage() != nil:
		body.ContactsArrayMessage.ContextInfo = ctx
	default:
		return attachQuotedContext(body, ctx)
	}
	return true
}

func (c *Client) prepareRichRow(ctx context.Context, cmd string, jid types.JID, a protocol.SendArgs, own types.JID) (store.Message, *waE2E.Message, error) {
	id := mediaMessageID(*a.ClientID)
	pending := "pending"
	m := store.Message{ID: id, ChatJID: jid.String(), SenderJID: own.String(), SenderName: "Tú", FromMe: true,
		Timestamp: time.Now().Unix(), Kind: richKind(cmd), Status: &pending, ClientID: *a.ClientID, Reactions: []store.Reaction{}}
	var quote *waE2E.ContextInfo
	var local *store.Quoted
	if a.ReplyTo != nil {
		if info, q := c.loadQuotedContext(jid.String(), *a.ReplyTo); info != nil && q != nil {
			quote, local = info, q
		}
	}
	var body *waE2E.Message
	var err error
	switch cmd {
	case "send_poll":
		body, err = buildPollBody(*a.Question, a.Options, *a.Multiple)
		if err != nil {
			return m, nil, err
		}
		options := make([]store.PollOption, len(a.Options))
		for i, name := range a.Options {
			options[i] = store.PollOption{Name: name}
		}
		m.Poll = &store.Poll{Question: *a.Question, Options: options, Multiple: *a.Multiple}
		if quote != nil && sendOutgoingQuote(body, quote) {
			m.Quoted = local
		}
	case "send_location":
		location := &waE2E.LocationMessage{DegreesLatitude: proto.Float64(*a.Latitude), DegreesLongitude: proto.Float64(*a.Longitude)}
		name := ""
		if a.Name != nil {
			name = *a.Name
		}
		if name != "" {
			location.Name = proto.String(name)
		}
		body = &waE2E.Message{LocationMessage: location}
		m.Location = &store.Location{Latitude: *a.Latitude, Longitude: *a.Longitude, Name: name}
		if quote != nil && sendOutgoingQuote(body, quote) {
			m.Quoted = local
		}
	case "send_contacts":
		cards, err := c.resolveContacts(ctx, a.JIDs)
		if err != nil {
			return m, nil, err
		}
		body = buildContactsBody(cards)
		if body == nil {
			return m, nil, ErrInvalidArgs
		}
		m.Contacts = make([]store.Contact, len(cards))
		for i := range cards {
			m.Contacts[i] = cards[i].Card
		}
		if quote != nil && sendOutgoingQuote(body, quote) {
			m.Quoted = local
		}
	case "send_sticker":
		data, st, err := c.chats.GetSticker(*a.StickerID)
		if err != nil {
			return m, nil, err
		}
		body = stickerStub(st, quote)
		m.Media = &store.Media{MIME: "image/webp", Size: uint64(len(data)), Width: st.Width, Height: st.Height, FileName: "sticker.webp"}
		if quote != nil {
			m.Quoted = local
		}
	default:
		return m, nil, ErrInvalidArgs
	}
	payload, err := proto.Marshal(body)
	if err != nil {
		return m, nil, err
	}
	m.RetryPayload = payload
	return m, body, nil
}

func (c *Client) sendRich(ctx context.Context, cmd string, jid types.JID, a protocol.SendArgs, net *mediaNet) (any, error) {
	kind := richKind(cmd)
	if jid.Server == types.NewsletterServer || jid.Server == types.BroadcastServer || kind == "" {
		return nil, ErrInvalidArgs
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	opCtx, cancel := context.WithTimeout(ctx, richTimeoutForKind(kind))
	defer cancel()
	return c.withTextFlight(opCtx, *a.ClientID, func() (any, error) {
		return c.sendRichOnce(opCtx, cmd, jid, a, net)
	})
}

func (c *Client) sendRichOnce(ctx context.Context, cmd string, jid types.JID, a protocol.SendArgs, net *mediaNet) (any, error) {
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	id := mediaMessageID(*a.ClientID)
	kind := richKind(cmd)
	old, findErr := c.chats.FindClient(*a.ClientID)
	switch {
	case findErr == nil:
		if old.ChatJID != jid.String() || old.ID != id || old.Kind != kind {
			return nil, ErrInvalidArgs
		}
		if old.Status == nil || *old.Status != "failed" {
			return map[string]any{"message": old}, nil
		}
		m, claimed, err := c.chats.BeginTextRetry(jid.String(), id)
		if err != nil {
			return nil, err
		}
		if !claimed {
			return map[string]any{"message": m}, nil
		}
		body := &waE2E.Message{}
		if len(m.RetryPayload) == 0 || proto.Unmarshal(m.RetryPayload, body) != nil {
			return nil, errors.New("retry payload unavailable")
		}
		c.emit("message_upsert", map[string]any{"message": m})
		c.chats.AdoptLast(m, c.emitRow)
		return c.deliverOutgoing(ctx, jid, m, body, net)
	case !errors.Is(findErr, sql.ErrNoRows):
		return nil, findErr
	}
	own := types.JID{}
	if net != nil && !net.own.IsEmpty() {
		own = net.own
	} else if cli := c.currentWA(); cli != nil && cli.Store != nil {
		own = cli.Store.GetJID().ToNonAD()
	}
	m, body, err := c.prepareRichRow(ctx, cmd, jid, a, own)
	if err != nil {
		return nil, err
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err = c.chats.PutMessage(m); err != nil {
		return nil, err
	}
	c.emit("message_upsert", map[string]any{"message": m})
	c.chats.AdoptLast(m, c.emitRow)
	return c.deliverOutgoing(ctx, jid, m, body, net)
}

func (c *Client) markOutgoing(jid types.JID, id, status string) {
	if updated, err := c.chats.UpdateMessageStatus(jid.String(), id, status); err == nil {
		c.emit("message_upsert", map[string]any{"message": updated})
		c.chats.SyncLast(jid.String(), id, "", c.emitRow)
	}
}

func (c *Client) deliverOutgoing(ctx context.Context, jid types.JID, m store.Message, body *waE2E.Message, net *mediaNet) (any, error) {
	if net == nil {
		c.markOutgoing(jid, m.ID, "failed")
		return nil, ErrOffline
	}
	if ctx.Err() != nil {
		if shouldMarkFailed(ctx) {
			c.markOutgoing(jid, m.ID, "failed")
		}
		return nil, ctx.Err()
	}
	stickerID := ""
	if m.Kind == "sticker" {
		stickerID = stickerIDFromStub(body)
		if stickerID == "" {
			c.markOutgoing(jid, m.ID, "failed")
			return nil, errors.New("invalid sticker payload")
		}
		data, _, err := c.chats.GetSticker(stickerID)
		if err != nil {
			c.markOutgoing(jid, m.ID, "failed")
			return nil, err
		}
		upload, err := net.upload(ctx, data, whatsmeow.MediaImage)
		if err != nil {
			if shouldMarkFailed(ctx) {
				c.markOutgoing(jid, m.ID, "failed")
			}
			return nil, err
		}
		body = buildStickerBody(body, upload)
		if body == nil {
			c.markOutgoing(jid, m.ID, "failed")
			return nil, errors.New("invalid sticker payload")
		}
		if err := c.chats.SaveMedia(jid.String(), m.ID, body); err != nil {
			c.markOutgoing(jid, m.ID, "failed")
			return nil, err
		}
	}
	resp, sendErr := net.send(ctx, jid, body, whatsmeow.SendRequestExtra{ID: m.ID, Timeout: 20 * time.Second})
	if sendErr != nil {
		if shouldMarkFailed(ctx) {
			c.markOutgoing(jid, m.ID, "failed")
		}
		return nil, sendErr
	}
	sent, err := c.chats.UpdateMessageStatus(jid.String(), m.ID, "sent")
	if err != nil {
		return nil, err
	}
	if !resp.Timestamp.IsZero() {
		sent.Timestamp = resp.Timestamp.Unix()
	}
	c.emit("message_upsert", map[string]any{"message": sent})
	c.chats.SyncLast(jid.String(), m.ID, "", c.emitRow)
	if stickerID != "" {
		_ = c.chats.TouchSticker(stickerID, time.Now().Unix())
	}
	return map[string]any{"message": sent}, nil
}

// retryOutgoing reenvía una fila propia failed con el mismo id y su RetryPayload;
// si ya no está failed devuelve la fila sin volver a enviarla.
func (c *Client) retryOutgoing(ctx context.Context, jid types.JID, clientID string, net *mediaNet) (any, error) {
	if jid.Server == types.NewsletterServer || jid.Server == types.BroadcastServer {
		return nil, ErrInvalidArgs
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	return c.withTextFlight(ctx, clientID, func() (any, error) {
		return c.retryOutgoingOnce(ctx, jid, clientID, net)
	})
}

func (c *Client) retryOutgoingOnce(ctx context.Context, jid types.JID, clientID string, net *mediaNet) (any, error) {
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	old, err := c.chats.FindClient(clientID)
	if err != nil {
		return nil, err
	}
	if old.ChatJID != jid.String() {
		return nil, ErrInvalidArgs
	}
	switch old.Kind {
	case "poll", "location", "contact", "sticker":
	default:
		return nil, ErrInvalidArgs
	}
	if old.Status == nil || *old.Status != "failed" {
		return map[string]any{"message": old}, nil
	}
	if net == nil {
		return nil, ErrOffline
	}
	opCtx, cancel := context.WithTimeout(ctx, richTimeoutForKind(old.Kind))
	defer cancel()
	m, claimed, err := c.chats.BeginTextRetry(jid.String(), old.ID)
	if err != nil {
		return nil, err
	}
	if !claimed {
		return map[string]any{"message": m}, nil
	}
	body := &waE2E.Message{}
	if len(m.RetryPayload) == 0 || proto.Unmarshal(m.RetryPayload, body) != nil {
		c.markOutgoing(jid, m.ID, "failed")
		return nil, errors.New("retry payload unavailable")
	}
	c.emit("message_upsert", map[string]any{"message": m})
	c.chats.AdoptLast(m, c.emitRow)
	return c.deliverOutgoing(opCtx, jid, m, body, net)
}
