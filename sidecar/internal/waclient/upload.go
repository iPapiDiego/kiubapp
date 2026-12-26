package waclient

import (
	"context"
	"database/sql"
	"encoding/base64"
	"errors"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"path/filepath"
	"strings"
	"time"
	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

// mediaNet son las dos operaciones de red de un envío multimedia.
type mediaNet struct {
	own    types.JID
	upload func(context.Context, []byte, whatsmeow.MediaType) (whatsmeow.UploadResponse, error)
	send   func(context.Context, types.JID, *waE2E.Message, ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error)
}

func (c *Client) sendMedia(parent context.Context, jid types.JID, a protocol.MediaArgs) (any, error) {
	var net *mediaNet
	if cli := c.currentWA(); cli != nil && cli.IsConnected() {
		net = &mediaNet{own: cli.Store.GetJID().ToNonAD(), upload: cli.Upload, send: cli.SendMessage}
	}
	return c.sendMediaOnce(parent, jid, a, net)
}

// sendMediaOnce admite un solo intento simultáneo por client_id y reenvía con el
// mismo id de mensaje las filas en estado failed; net es nil sin conexión.
func (c *Client) sendMediaOnce(parent context.Context, jid types.JID, a protocol.MediaArgs, net *mediaNet) (any, error) {
	return c.withTextFlight(parent, *a.ClientID, func() (any, error) {
		prior, owned, err := c.reserveMedia(jid, a)
		if err != nil {
			return nil, err
		}
		if prior != nil && !owned {
			return map[string]any{"message": *prior}, nil
		}
		result, err := c.deliverMedia(parent, jid, a, net, prior)
		if err != nil {
			id := mediaMessageID(*a.ClientID)
			if failed, updateErr := c.chats.UpdateMessageStatus(jid.String(), id, "failed"); updateErr == nil {
				c.emit("message_upsert", map[string]any{"message": failed})
				c.chats.SyncLast(jid.String(), id, "", c.emitRow)
			}
		}
		return result, err
	})
}

func mediaMessageID(clientID string) string {
	return strings.ToUpper(strings.ReplaceAll(clientID, "-", ""))
}

// reserveMedia deja en pending la fila que este intento debe enviar. owned es
// false cuando el mensaje ya está en curso o enviado. Las notas de voz crean la
// fila antes de subir, para conservarla aunque falle la red.
func (c *Client) reserveMedia(jid types.JID, a protocol.MediaArgs) (*store.Message, bool, error) {
	id := mediaMessageID(*a.ClientID)
	old, err := c.chats.FindClient(*a.ClientID)
	switch {
	case err == nil:
		if old.Status == nil || *old.Status != "failed" {
			return &old, false, nil
		}
		if old.ChatJID != jid.String() || old.ID != id {
			return nil, false, errors.New("client id does not match message")
		}
		claimed, owned, err := c.chats.BeginTextRetry(jid.String(), id)
		if err != nil {
			return nil, false, err
		}
		if owned {
			c.emit("message_upsert", map[string]any{"message": claimed})
			c.chats.AdoptLast(claimed, c.emitRow)
		}
		return &claimed, owned, nil
	case !errors.Is(err, sql.ErrNoRows):
		return nil, false, err
	case a.Seconds == nil:
		return nil, false, nil
	}
	own := ""
	if cli := c.currentWA(); cli != nil && cli.Store != nil {
		own = cli.Store.GetJID().ToNonAD().String()
	}
	pending := "pending"
	item := store.Message{ID: id, ChatJID: jid.String(), SenderJID: own, SenderName: "Tú", FromMe: true,
		Timestamp: time.Now().Unix(), Kind: "voice", Media: &store.Media{MIME: "audio/ogg; codecs=opus", Duration: *a.Seconds, FileName: "Nota de voz.ogg", Waveform: store.NormalizeWaveform(a.Waveform)},
		Reactions: []store.Reaction{}, ClientID: *a.ClientID, Status: &pending}
	if err := c.chats.PutMessage(item); err != nil {
		return nil, false, err
	}
	c.emit("message_upsert", map[string]any{"message": item})
	c.chats.AdoptLast(item, c.emitRow)
	return &item, true, nil
}

// deliverMedia sube y envía; el llamador marca failed si devuelve error.
func (c *Client) deliverMedia(parent context.Context, jid types.JID, a protocol.MediaArgs, net *mediaNet, prior *store.Message) (any, error) {
	if net == nil {
		if a.Seconds != nil {
			return nil, errors.New("unavailable")
		}
		return nil, ErrOffline
	}
	data, mime, err := media.ReadUpload(*a.Path, *a.Kind)
	if err != nil {
		return nil, err
	}
	if a.Seconds != nil {
		if len(data) < 47 || string(data[:4]) != "OggS" || string(data[28:36]) != "OpusHead" {
			return nil, errors.New("invalid voice")
		}
		mime = "audio/ogg; codecs=opus"
	}
	ctx, cancel := context.WithTimeout(parent, 3*time.Minute)
	defer cancel()
	kind := map[string]whatsmeow.MediaType{"image": whatsmeow.MediaImage, "video": whatsmeow.MediaVideo, "audio": whatsmeow.MediaAudio, "document": whatsmeow.MediaDocument}[*a.Kind]
	upload, err := net.upload(ctx, data, kind)
	if err != nil {
		return nil, err
	}
	body := buildMediaMessage(*a.Kind, mime, filepath.Base(*a.Path), a.Caption, upload)
	if body == nil {
		return nil, errors.New("invalid media")
	}
	imageWidth, imageHeight := applyUploadImageDimensions(body, data)
	audioSeconds := uint32(0)
	if a.Seconds != nil {
		applyVoiceMetadata(body, *a.Seconds, a.Waveform)
	} else if *a.Kind == "audio" {
		audioSeconds = applyUploadAudioDuration(body, data, mime)
	}
	if body.ImageMessage != nil {
		if preview := media.Thumbnail(data); preview != nil {
			if raw, e := base64.StdEncoding.DecodeString(strings.TrimPrefix(*preview, "data:image/jpeg;base64,")); e == nil {
				body.ImageMessage.JPEGThumbnail = raw
			}
		}
	}
	id, own := mediaMessageID(*a.ClientID), net.own
	m := store.Message{ID: id, ChatJID: jid.String(), SenderJID: own.String(), SenderName: "Tú", FromMe: true, Timestamp: time.Now().Unix(), Kind: *a.Kind, Caption: a.Caption, Media: &store.Media{MIME: mime, Size: upload.FileLength, Duration: audioSeconds, FileName: filepath.Base(*a.Path), Width: imageWidth, Height: imageHeight}, Reactions: []store.Reaction{}, ClientID: *a.ClientID}
	if a.Seconds != nil {
		m.Kind = "voice"
		m.Media.FileName = "Nota de voz.ogg"
		m.Media.Duration = *a.Seconds
		m.Media.Waveform = store.NormalizeWaveform(a.Waveform)
	}
	pending := "pending"
	m.Status = &pending
	if body.ImageMessage != nil && len(body.ImageMessage.JPEGThumbnail) > 0 {
		m.Media.HasThumb = true
	}
	replyTo := a.ReplyTo
	if prior != nil {
		m.Timestamp = prior.Timestamp
		if replyTo == nil && prior.Quoted != nil {
			replyTo = &prior.Quoted.ID
		}
	}
	if replyTo != nil {
		ctxInfo, local := c.loadQuotedContext(jid.String(), *replyTo)
		if ctxInfo != nil && local != nil {
			attachQuotedContext(body, ctxInfo)
			m.Quoted = local
		} else if prior != nil && prior.Quoted != nil {
			return nil, errors.New("original quote unavailable for retry")
		}
	}
	if len(a.Mentions) > 0 {
		applyMediaMentions(body, a.Mentions)
		m.Mentions = append([]string(nil), a.Mentions...)
	}
	if err = c.chats.PutMessage(m); err != nil {
		return nil, err
	}
	if err = c.chats.SaveMedia(jid.String(), id, body); err != nil {
		return nil, err
	}
	c.emit("message_upsert", map[string]any{"message": m})
	c.chats.AdoptLast(m, c.emitRow)
	resp, err := net.send(ctx, jid, body, whatsmeow.SendRequestExtra{ID: id, Timeout: 20 * time.Second})
	if err != nil {
		return nil, err
	}
	if !resp.Timestamp.IsZero() {
		m.Timestamp = resp.Timestamp.Unix()
	}
	m, err = c.chats.UpdateMessageStatus(jid.String(), id, "sent")
	if err != nil {
		return nil, err
	}
	c.emit("message_upsert", map[string]any{"message": m})
	c.chats.SyncLast(jid.String(), id, "", c.emitRow)
	return map[string]any{"message": m}, nil
}

// applyUploadImageDimensions rellena las medidas conocidas de una imagen propia al enviarla.
func applyUploadImageDimensions(body *waE2E.Message, data []byte) (uint32, uint32) {
	if body == nil || body.ImageMessage == nil {
		return 0, 0
	}
	w, h := store.MediaDimensions(media.ImageDimensions(data))
	if w == 0 {
		return 0, 0
	}
	body.ImageMessage.Width = &w
	body.ImageMessage.Height = &h
	return w, h
}

func buildMediaMessage(kind, mime, name string, caption *string, u whatsmeow.UploadResponse) *waE2E.Message {
	switch kind {
	case "image":
		return &waE2E.Message{ImageMessage: &waE2E.ImageMessage{URL: &u.URL, DirectPath: &u.DirectPath, MediaKey: u.MediaKey, FileEncSHA256: u.FileEncSHA256, FileSHA256: u.FileSHA256, FileLength: &u.FileLength, Mimetype: &mime, Caption: caption}}
	case "video":
		return &waE2E.Message{VideoMessage: &waE2E.VideoMessage{URL: &u.URL, DirectPath: &u.DirectPath, MediaKey: u.MediaKey, FileEncSHA256: u.FileEncSHA256, FileSHA256: u.FileSHA256, FileLength: &u.FileLength, Mimetype: &mime, Caption: caption}}
	case "audio":
		return &waE2E.Message{AudioMessage: &waE2E.AudioMessage{URL: &u.URL, DirectPath: &u.DirectPath, MediaKey: u.MediaKey, FileEncSHA256: u.FileEncSHA256, FileSHA256: u.FileSHA256, FileLength: &u.FileLength, Mimetype: &mime, Caption: caption}}
	case "document":
		return &waE2E.Message{DocumentMessage: &waE2E.DocumentMessage{URL: &u.URL, DirectPath: &u.DirectPath, MediaKey: u.MediaKey, FileEncSHA256: u.FileEncSHA256, FileSHA256: u.FileSHA256, FileLength: &u.FileLength, Mimetype: &mime, FileName: &name, Caption: caption}}
	}
	return nil
}
