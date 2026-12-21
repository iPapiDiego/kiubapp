package waclient

import (
	"context"
	"encoding/base64"
	"errors"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"path/filepath"
	"strings"
	"time"
	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

func (c *Client) sendMedia(parent context.Context, jid types.JID, a protocol.MediaArgs) (any, error) {
	if a.Seconds == nil {
		if old, err := c.chats.FindClient(*a.ClientID); err == nil {
			return map[string]any{"message": old}, nil
		}
	}
	cli := c.currentWA()
	if cli == nil || !cli.IsConnected() {
		return nil, errors.New("unavailable")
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
	upload, err := cli.Upload(ctx, data, kind)
	if err != nil {
		return nil, err
	}
	body := buildMediaMessage(*a.Kind, mime, filepath.Base(*a.Path), a.Caption, upload)
	if body == nil {
		return nil, errors.New("invalid media")
	}
	if a.Seconds != nil {
		applyVoiceMetadata(body, *a.Seconds, a.Waveform)
	}
	if body.ImageMessage != nil {
		if preview := media.Thumbnail(data); preview != nil {
			if raw, e := base64.StdEncoding.DecodeString(strings.TrimPrefix(*preview, "data:image/jpeg;base64,")); e == nil {
				body.ImageMessage.JPEGThumbnail = raw
			}
		}
	}
	id := strings.ToUpper(strings.ReplaceAll(*a.ClientID, "-", ""))
	own := cli.Store.GetJID().ToNonAD()
	m := store.Message{ID: id, ChatJID: jid.String(), SenderJID: own.String(), SenderName: "Tú", FromMe: true, Timestamp: time.Now().Unix(), Kind: *a.Kind, Caption: a.Caption, Media: &store.Media{MIME: mime, Size: upload.FileLength, FileName: filepath.Base(*a.Path)}, Reactions: []store.Reaction{}, ClientID: *a.ClientID}
	if a.Seconds != nil {
		m.Kind = "voice"
		m.Media.FileName = "Nota de voz.ogg"
		m.Media.Duration = *a.Seconds
	}
	pending := "pending"
	m.Status = &pending
	if body.ImageMessage != nil && len(body.ImageMessage.JPEGThumbnail) > 0 {
		m.Media.HasThumb = true
	}
	if a.ReplyTo != nil {
		q, e := c.chats.GetMessage(jid.String(), *a.ReplyTo)
		if e != nil {
			return nil, e
		}
		text := ""
		if q.Text != nil {
			text = *q.Text
		}
		ctxInfo := &waE2E.ContextInfo{StanzaID: proto.String(q.ID), Participant: proto.String(q.SenderJID), QuotedMessage: &waE2E.Message{Conversation: proto.String(text)}}
		switch {
		case body.ImageMessage != nil:
			body.ImageMessage.ContextInfo = ctxInfo
		case body.VideoMessage != nil:
			body.VideoMessage.ContextInfo = ctxInfo
		case body.AudioMessage != nil:
			body.AudioMessage.ContextInfo = ctxInfo
		case body.DocumentMessage != nil:
			body.DocumentMessage.ContextInfo = ctxInfo
		}
		r := []rune(text)
		if len(r) > 120 {
			r = r[:120]
		}
		m.Quoted = &store.Quoted{ID: q.ID, SenderName: q.SenderName, Preview: string(r)}
	}
	if err = c.chats.PutMessage(m); err != nil {
		return nil, err
	}
	if err = c.chats.SaveMedia(jid.String(), id, body); err != nil {
		return nil, err
	}
	c.emit("message_upsert", map[string]any{"message": m})
	if chat, e := c.chats.Update(jid.String(), func(chat *store.Chat) {
		label := map[string]string{"image": "📷 Foto", "video": "📹 Video", "audio": "🎤 Audio", "document": "📄 Documento"}[*a.Kind]
		last := &store.Last{ID: id, Preview: label, FromMe: true, Timestamp: m.Timestamp, Status: &pending}
		store.ApplyLastMetadata(last, m, false)
		chat.Last = last
	}); e == nil {
		c.emit("chat_upsert", map[string]any{"chat": chat})
	}
	resp, err := cli.SendMessage(ctx, jid, body, whatsmeow.SendRequestExtra{ID: id, Timeout: 20 * time.Second})
	state := "sent"
	if err != nil {
		state = "failed"
	} else if !resp.Timestamp.IsZero() {
		m.Timestamp = resp.Timestamp.Unix()
	}
	m, updateErr := c.chats.UpdateMessageStatus(jid.String(), id, state)
	if updateErr != nil {
		return nil, updateErr
	}
	c.emit("message_upsert", map[string]any{"message": m})
	if err != nil {
		return nil, err
	}
	return map[string]any{"message": m}, nil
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
