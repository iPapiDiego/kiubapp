package waclient

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"os"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

// forwardNet son las operaciones de red de un reenvío; nil sin conexión.
type forwardNet struct {
	mediaNet
	// canWrite rechaza los grupos donde la cuenta no puede escribir.
	canWrite func(context.Context, types.JID) error
	// fetch descarga a la caché el archivo original cuando hay que volver a subirlo.
	fetch func(ctx context.Context, chat types.JID, id string) error
}

// BeginForward atiende el reenvío y la consulta de grupos vetados.
func (c *Client) BeginForward(cmd string, a protocol.ForwardArgs, done func(any, error)) {
	ctx, finish, ok := c.startOperation()
	if !ok {
		done(nil, errors.New("operation unavailable"))
		return
	}
	go func() {
		defer finish()
		if cmd == "forward_blocked" {
			done(c.forwardBlocked(ctx))
			return
		}
		// Sin lote no habría tope de envíos por confirmación.
		if a.BatchID == "" {
			done(nil, errForwardCap)
			return
		}
		done(c.forward(ctx, a, c.forwardNet()))
	}()
}

func (c *Client) forwardNet() *forwardNet {
	cli := c.currentWA()
	if cli == nil || !cli.IsConnected() {
		return nil
	}
	return &forwardNet{
		mediaNet: mediaNet{own: cli.Store.GetJID().ToNonAD(), upload: cli.Upload, send: cli.SendMessage},
		canWrite: func(ctx context.Context, jid types.JID) error {
			info, err := c.groups.info(ctx, jid, cli.GetGroupInfo)
			if err != nil {
				return err
			}
			if !groupWritable(c.people(ctx, cli), info) {
				return errors.New("group is read only")
			}
			return nil
		},
		fetch: func(ctx context.Context, chat types.JID, id string) error {
			value := chat.String()
			_, err := c.mediaOperation(ctx, "media_download", protocol.MediaArgs{ChatJID: &value, MessageID: &id})
			return err
		},
	}
}

// forward envía un mensaje a un destino. Con un client_id ya usado y fallido,
// reintenta esa misma fila sin volver a leer el original.
func (c *Client) forward(parent context.Context, a protocol.ForwardArgs, net *forwardNet) (any, error) {
	to, err := types.ParseJID(a.ToJID)
	if err != nil {
		return nil, err
	}
	from, err := types.ParseJID(a.ChatJID)
	if err != nil {
		return nil, err
	}
	to, from = c.syncer.Canonical(to), c.syncer.Canonical(from)
	return c.withTextFlight(parent, a.ClientID, func() (any, error) {
		ctx, cancel := context.WithTimeout(parent, 3*time.Minute)
		defer cancel()
		chat, id := to.String(), mediaMessageID(a.ClientID)
		old, err := c.chats.FindClient(a.ClientID)
		switch {
		case err == nil:
			return c.retryForward(ctx, to, id, old, net)
		case !errors.Is(err, sql.ErrNoRows):
			return nil, err
		}
		if net != nil && to.Server == types.GroupServer {
			if err := net.canWrite(ctx, to); err != nil {
				return nil, err
			}
		}
		source, err := c.chats.GetMessage(from.String(), a.MessageID)
		if err != nil || !forwardable(source) {
			return nil, errNotForwardable
		}
		if err := claimForward(source, a.BatchID, chat); err != nil {
			return nil, err
		}
		body, err := c.forwardBodyFor(ctx, from, source, chat, id, net)
		if err != nil {
			return nil, err
		}
		m, err := c.storeForward(source, body, chat, id, a.ClientID, net)
		if err != nil {
			return nil, err
		}
		return c.deliverForward(ctx, to, m, body, net)
	})
}

// forwardBodyFor arma el mensaje saliente. El archivo se copia a la caché del
// destino para verlo al instante y para poder resubirlo en un reintento.
func (c *Client) forwardBodyFor(ctx context.Context, from types.JID, source store.Message, chat, id string, net *forwardNet) (*waE2E.Message, error) {
	descriptor, err := c.chats.Media(from.String(), source.ID)
	if source.Kind == "text" {
		var thumb []byte
		if err == nil {
			thumb = descriptor.GetExtendedTextMessage().GetJPEGThumbnail()
		}
		body := textCopy(source, thumb)
		markForwarded(body, source.Forwarded+1)
		return body, nil
	}
	if err != nil {
		return nil, errNotForwardable
	}
	if viewOnceDescriptor(descriptor) {
		return nil, errNotForwardable
	}
	body, err := mediaCopy(source.Kind, descriptor, source.Caption)
	if err != nil {
		return nil, err
	}
	c.carryStickerSound(body, from, source, chat, id)
	refs, _ := refsOf(body)
	reusable := refs.complete() && stillValid(**refs.direct, time.Unix(source.Timestamp, 0), time.Now())
	cached := c.copyCached(from.String(), source.ID, chat, id, source.Media.MIME)
	if !reusable {
		if !cached {
			if net == nil || net.fetch(ctx, from, source.ID) != nil || !c.copyCached(from.String(), source.ID, chat, id, source.Media.MIME) {
				return nil, errors.New("media unavailable")
			}
		}
		refs.strip()
	}
	markForwarded(body, source.Forwarded+1)
	return body, nil
}

func viewOnceDescriptor(m *waE2E.Message) bool {
	return m.GetImageMessage().GetViewOnce() || m.GetVideoMessage().GetViewOnce() || m.GetAudioMessage().GetViewOnce()
}

func (c *Client) copyCached(fromChat, fromID, chat, id, mime string) bool {
	path, ok := c.media.Get(fromChat, fromID, mime)
	if !ok {
		return false
	}
	if fromChat == chat && fromID == id {
		return true
	}
	file, err := os.Open(path)
	if err != nil {
		return false
	}
	defer file.Close()
	_, _, err = c.media.Put(chat, id, mime, file)
	return err == nil
}

// storeForward deja la fila en pending antes de subir o enviar, como un envío normal.
func (c *Client) storeForward(source store.Message, body *waE2E.Message, chat, id, clientID string, net *forwardNet) (store.Message, error) {
	own := ""
	if net != nil {
		own = net.own.String()
	} else if cli := c.currentWA(); cli != nil && cli.Store != nil {
		own = cli.Store.GetJID().ToNonAD().String()
	}
	pending := "pending"
	m := store.Message{ID: id, ChatJID: chat, SenderJID: own, SenderName: "Tú", FromMe: true, Timestamp: time.Now().Unix(),
		Kind: source.Kind, Text: source.Text, Caption: source.Caption, Reactions: []store.Reaction{}, ClientID: clientID,
		Status: &pending, Forwarded: source.Forwarded + 1}
	if source.Media != nil {
		copied := *source.Media
		m.Media = &copied
	}
	if text := body.GetExtendedTextMessage(); text.GetMatchedText() != "" {
		card := *source.Link
		card.HasThumb = card.HasThumb && len(text.GetJPEGThumbnail()) > 0
		m.Link = &card
	}
	var err error
	if m.RetryPayload, err = proto.Marshal(body); err != nil {
		return m, err
	}
	if err = c.chats.PutMessage(m); err != nil {
		return m, err
	}
	if m.Media != nil || m.Link != nil && m.Link.HasThumb {
		if err = c.chats.SaveMedia(chat, id, body); err != nil {
			return m, err
		}
	}
	c.emit("message_upsert", map[string]any{"message": m})
	c.chats.AdoptLast(m, c.emitRow)
	return m, nil
}

func (c *Client) retryForward(ctx context.Context, to types.JID, id string, old store.Message, net *forwardNet) (any, error) {
	if old.ChatJID != to.String() || old.ID != id || old.Forwarded == 0 {
		return nil, errors.New("client id does not match message")
	}
	if old.Status == nil || *old.Status != "failed" {
		return map[string]any{"message": old}, nil
	}
	body := &waE2E.Message{}
	if len(old.RetryPayload) == 0 || proto.Unmarshal(old.RetryPayload, body) != nil {
		return nil, errNotForwardable
	}
	claimed, owned, err := c.chats.BeginTextRetry(to.String(), id)
	if err != nil {
		return nil, err
	}
	if !owned {
		return map[string]any{"message": claimed}, nil
	}
	c.emit("message_upsert", map[string]any{"message": claimed})
	c.chats.AdoptLast(claimed, c.emitRow)
	return c.deliverForward(ctx, to, claimed, body, net)
}

// reupload sube desde la caché del destino cuando las claves ya no sirven.
func (c *Client) reupload(ctx context.Context, m store.Message, body *waE2E.Message, net *forwardNet) error {
	if err := c.reuploadSound(ctx, m, body, net); err != nil {
		return err
	}
	refs, ok := refsOf(body)
	if !ok || refs.complete() {
		return nil
	}
	path, found := c.media.Get(m.ChatJID, m.ID, m.Media.MIME)
	if !found {
		return errors.New("media unavailable")
	}
	file, err := os.Open(path)
	if err != nil {
		return errors.New("media unavailable")
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, media.MaxItemBytes+1))
	if err != nil || int64(len(data)) > media.MaxItemBytes {
		return errors.New("media unavailable")
	}
	var uploaded whatsmeow.UploadResponse
	if uploaded, err = net.upload(ctx, data, refs.kind); err != nil {
		return err
	}
	refs.fill(uploaded)
	return c.chats.SaveMedia(m.ChatJID, m.ID, body)
}

func (c *Client) deliverForward(ctx context.Context, to types.JID, m store.Message, body *waE2E.Message, net *forwardNet) (any, error) {
	err := errors.New("unavailable")
	var resp whatsmeow.SendResponse
	if net != nil {
		if err = c.reupload(ctx, m, body, net); err == nil {
			resp, err = net.send(ctx, to, body, whatsmeow.SendRequestExtra{ID: m.ID, Timeout: 20 * time.Second})
		}
	}
	status := "sent"
	if err != nil {
		status = "failed"
	} else if !resp.Timestamp.IsZero() {
		m.Timestamp = resp.Timestamp.Unix()
	}
	updated, updateErr := c.chats.UpdateMessageStatus(m.ChatJID, m.ID, status)
	if updateErr != nil {
		return nil, updateErr
	}
	c.emit("message_upsert", map[string]any{"message": updated})
	c.chats.SyncLast(m.ChatJID, m.ID, "", c.emitRow)
	if err != nil {
		return nil, err
	}
	return map[string]any{"message": updated}, nil
}
