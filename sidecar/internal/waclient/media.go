package waclient

import (
	"context"
	"errors"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"os"
	"time"
	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

// Media ejecuta operaciones de galería y multimedia sin registrar datos sensibles.
func (c *Client) Media(cmd string, a protocol.MediaArgs) (any, error) {
	parent, finish, ok := c.startOperation()
	if !ok {
		return nil, errors.New("operation unavailable")
	}
	defer finish()
	return c.mediaOperation(parent, cmd, a)
}
func (c *Client) mediaOperation(parent context.Context, cmd string, a protocol.MediaArgs) (any, error) {
	if cmd == "gallery_list" || cmd == "starred_list" {
		var chat *string
		if a.ChatJID != nil {
			jid, _ := types.ParseJID(*a.ChatJID)
			value := c.syncer.Canonical(jid).String()
			chat = &value
		}
		return c.chats.Gallery(a.Kinds, chat, cmd == "starred_list", *a.Limit, a.Before)
	}
	jid, err := types.ParseJID(*a.ChatJID)
	if err != nil {
		return nil, err
	}
	jid = c.syncer.Canonical(jid)
	chat := jid.String()
	if cmd == "send_voice" {
		return c.sendVoice(parent, jid, a)
	}
	if cmd == "send_media" {
		return c.sendMedia(parent, jid, a)
	}
	m, err := c.chats.GetMessage(chat, *a.MessageID)
	var statusSource []byte
	if err != nil {
		item, source, e := c.chats.Status(chat, *a.MessageID)
		if e != nil {
			return nil, err
		}
		m = store.Message{ID: item.ID, Media: item.Media}
		statusSource = source
	}
	if cmd == "star" && (m.Kind == "system" || m.Kind == "waiting") {
		return nil, errNotAllowed
	}
	getSource := func() (*waE2E.Message, error) {
		if len(statusSource) > 0 {
			m := &waE2E.Message{}
			if err := proto.Unmarshal(statusSource, m); err != nil {
				return nil, err
			}
			return m, nil
		}
		return c.chats.Media(chat, m.ID)
	}
	if cmd == "message_thumb" {
		source, err := getSource()
		if err != nil {
			return map[string]any{"png": nil}, nil
		}
		if m.Kind == "text" && m.Link != nil && source.GetExtendedTextMessage() != nil {
			return map[string]any{"png": media.LinkThumbnail(thumbnail(source))}, nil
		}
		return map[string]any{"png": media.Thumbnail(thumbnail(source))}, nil
	}
	conn := c.currentWA()
	if conn == nil || !conn.IsConnected() {
		if cmd != "media_download" {
			return nil, errors.New("unavailable")
		}
	}
	ctx, cancel := context.WithTimeout(parent, 3*time.Minute)
	defer cancel()
	switch cmd {
	case "star":
		sender, err := types.ParseJID(m.SenderJID)
		if err != nil {
			return nil, err
		}
		if err = conn.SendAppState(ctx, appstate.BuildStar(jid, sender, m.ID, m.FromMe, *a.Starred)); err != nil {
			return nil, err
		}
		m.Starred = *a.Starred
		if err = c.chats.PutMessage(m); err == nil {
			c.emit("message_upsert", map[string]any{"message": m})
		}
		return map[string]any{}, err
	case "media_download":
		if m.Media == nil || m.Media.Size > uint64(media.MaxItemBytes) {
			return nil, errors.New("invalid media")
		}
		if a.Sound != nil && *a.Sound {
			return c.soundDownload(ctx, conn, chat, m.ID, getSource)
		}
		if path, ok := c.media.Get(chat, m.ID, m.Media.MIME); ok {
			info, err := os.Stat(path)
			if err != nil {
				return nil, errors.New("cache unavailable")
			}
			if m.Kind == "sticker" {
				c.noteStickerPath(path)
			}
			return c.mediaResult(chat, m.ID, m.Media.MIME, path, info.Size()), nil
		}
		if conn == nil || !conn.IsConnected() {
			return nil, errors.New("unavailable")
		}
		source, err := getSource()
		if err != nil {
			return nil, err
		}
		file := downloadable(source)
		if file == nil {
			return nil, errors.New("unavailable")
		}
		last := int64(-1)
		progress := func(n int64) {
			if n < 0 {
				return
			}
			if m.Media.Size > 0 && uint64(n) > m.Media.Size {
				n = int64(m.Media.Size)
			}
			if n == last || n-last < 256*1024 {
				return
			}
			last = n
			c.emit("media_progress", map[string]any{"chat_jid": chat, "message_id": m.ID, "received": n, "total": m.Media.Size})
		}
		path, size, err := c.media.Download(chat, m.ID, m.Media.MIME, int64(m.Media.Size), func(f *media.LimitedFile) error {
			err := conn.DownloadToFile(ctx, file, f)
			if channelMediaGone(jid, err) {
				return ErrMediaGone
			}
			if !mediaExpired(err) || jid.Server == types.NewsletterServer || len(file.GetMediaKey()) == 0 {
				return err
			}
			sender, parseErr := types.ParseJID(m.SenderJID)
			if parseErr != nil {
				return parseErr
			}
			info := retryMessageInfo(jid, sender, m.FromMe, m.ID)
			if original, parseErr := types.ParseJID(m.OriginalChatJID); m.OriginalChatJID == "" || parseErr == nil {
				var resolveLID func(types.JID) types.JID
				if m.OriginalChatJID == "" && m.FromMe && jid.Server == types.DefaultUserServer && conn != nil && conn.Store != nil {
					resolveLID = func(id types.JID) types.JID {
						if lid, lidErr := conn.Store.LIDs.GetLIDForPN(ctx, id); lidErr == nil {
							return lid
						}
						return types.JID{}
					}
				}
				info = retryMessageInfoStored(jid, original, sender, m.FromMe, m.ID, resolveLID)
			}
			c.emit("media_retry", map[string]any{"chat_jid": chat, "message_id": m.ID})
			if err = retryMedia(ctx, conn, info, source, func(updated *waE2E.Message) error {
				if len(statusSource) > 0 {
					return nil
				}
				return c.chats.SaveMedia(chat, m.ID, updated)
			}); err != nil {
				return err
			}
			if err = f.Truncate(0); err != nil {
				return err
			}
			if _, err = f.Seek(0, 0); err != nil {
				return err
			}
			return conn.DownloadToFile(ctx, downloadable(source), f)
		}, progress)
		if err != nil {
			return nil, err
		}
		c.emit("media_progress", map[string]any{"chat_jid": chat, "message_id": m.ID, "received": size, "total": size})
		if m.Kind == "sticker" {
			c.noteStickerPath(path)
		}
		return c.mediaResult(chat, m.ID, m.Media.MIME, path, size), nil
	}
	return nil, errors.New("unknown command")
}
func thumbnail(m *waE2E.Message) []byte {
	switch {
	case m.GetImageMessage() != nil:
		return m.GetImageMessage().GetJPEGThumbnail()
	case m.GetVideoMessage() != nil:
		return m.GetVideoMessage().GetJPEGThumbnail()
	case m.GetDocumentMessage() != nil:
		return m.GetDocumentMessage().GetJPEGThumbnail()
	case m.GetExtendedTextMessage() != nil:
		return m.GetExtendedTextMessage().GetJPEGThumbnail()
	}
	return nil
}
func downloadable(m *waE2E.Message) whatsmeow.DownloadableMessage {
	switch {
	case m.GetImageMessage() != nil:
		return m.GetImageMessage()
	case m.GetVideoMessage() != nil:
		return m.GetVideoMessage()
	case m.GetAudioMessage() != nil:
		return m.GetAudioMessage()
	case m.GetDocumentMessage() != nil:
		return m.GetDocumentMessage()
	case m.GetStickerMessage() != nil:
		return m.GetStickerMessage()
	}
	return nil
}
func (c *Client) BeginMedia(cmd string, args protocol.MediaArgs, done func(any, error)) {
	ctx, finish, ok := c.startOperation()
	if !ok {
		done(nil, errors.New("operation unavailable"))
		return
	}
	go func() { defer finish(); v, err := c.mediaOperation(ctx, cmd, args); done(v, err) }()
}

// ClearMedia vacía la caché sin tocar los datos de sesión.
func (c *Client) ClearMedia() error {
	_, finish, ok := c.startOperation()
	if !ok {
		return errors.New("operation unavailable")
	}
	defer finish()
	return c.media.Clear()
}
