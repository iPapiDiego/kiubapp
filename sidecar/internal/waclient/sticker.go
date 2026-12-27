package waclient

import (
	"bytes"
	"context"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"golang.org/x/sys/unix"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/store"
)

// Sticker es el alias público del tipo guardado en la biblioteca.
type Sticker = store.Sticker

func readStickerFile(path string) ([]byte, error) {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path {
		return nil, ErrInvalidArgs
	}
	fd, err := unix.Open(path, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return nil, errors.New("file unavailable")
	}
	f := os.NewFile(uintptr(fd), "sticker")
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return nil, errors.New("file unavailable")
	}
	if info.Size() < 1 {
		return nil, media.ErrUnsupportedFormat
	}
	if info.Size() > media.MaxAnimatedStickerBytes {
		return nil, media.ErrTooLarge
	}
	data, err := io.ReadAll(io.LimitReader(f, media.MaxAnimatedStickerBytes+1))
	if err != nil {
		return nil, errors.New("file unavailable")
	}
	if len(data) > media.MaxAnimatedStickerBytes {
		return nil, media.ErrTooLarge
	}
	return data, nil
}

// importSticker valida un WebP local, le quita EXIF/XMP y lo guarda en la
// biblioteca como guardado; el id sale de los bytes ya limpios.
func (c *Client) importSticker(path string) (Sticker, error) {
	raw, err := readStickerFile(path)
	if err != nil {
		return Sticker{}, err
	}
	data, err := media.CleanSticker(raw)
	if err != nil {
		return Sticker{}, err
	}
	info, err := media.InspectSticker(data)
	if err != nil {
		return Sticker{}, err
	}
	return c.chats.PutSticker(data, info.Width, info.Height, info.Animated, true, 0)
}

func (c *Client) stickerOpen(id string) (any, error) {
	data, _, err := c.chats.GetSticker(id)
	if err != nil {
		return nil, err
	}
	path, size, err := c.media.Put("stickers", id, "image/webp", bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	return map[string]any{"path": path, "mime": "image/webp", "size": size}, nil
}

func (c *Client) stickerList() (any, error) {
	saved, recent, err := c.chats.ListStickers()
	if err != nil {
		return nil, err
	}
	return map[string]any{"saved": saved, "recent": recent}, nil
}

func (c *Client) stickerSetSaved(id string, saved bool) (any, error) {
	if err := c.chats.SetStickerSaved(id, saved); err != nil {
		return nil, err
	}
	return map[string]any{}, nil
}

func (c *Client) noteStickerPath(path string) {
	raw, err := readBoundedSticker(path)
	if err != nil {
		return
	}
	data, err := media.CleanSticker(raw)
	if err != nil {
		return
	}
	info, err := media.InspectSticker(data)
	if err != nil {
		return
	}
	_, _ = c.chats.PutSticker(data, info.Width, info.Height, info.Animated, false, time.Now().Unix())
}

func readBoundedSticker(path string) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, media.MaxAnimatedStickerBytes+1))
	if err != nil || len(data) > media.MaxAnimatedStickerBytes {
		return nil, errors.New("sticker unavailable")
	}
	return data, nil
}

func (c *Client) downloadSticker(ctx context.Context, jid types.JID, m store.Message) (string, error) {
	chat := jid.String()
	mime := "image/webp"
	if m.Media != nil && m.Media.MIME != "" {
		mime = m.Media.MIME
	}
	if path, ok := c.media.Get(chat, m.ID, mime); ok {
		return path, nil
	}
	conn := c.currentWA()
	if conn == nil || !conn.IsConnected() {
		return "", ErrOffline
	}
	source, err := c.chats.Media(chat, m.ID)
	if err != nil {
		return "", err
	}
	file := downloadable(source)
	if file == nil {
		return "", errors.New("unavailable")
	}
	expected := int64(0)
	if m.Media != nil {
		expected = int64(m.Media.Size)
	}
	path, _, err := c.media.Download(chat, m.ID, mime, expected, func(f *media.LimitedFile) error {
		return conn.DownloadToFile(ctx, file, f)
	}, nil)
	return path, err
}

func (c *Client) stickerSaveMessage(ctx context.Context, jid types.JID, messageID string) (any, error) {
	m, err := c.chats.GetMessage(jid.String(), messageID)
	if err != nil {
		return nil, err
	}
	if m.Kind != "sticker" || m.Media == nil {
		return nil, ErrInvalidArgs
	}
	path, err := c.downloadSticker(ctx, jid, m)
	if err != nil {
		return nil, err
	}
	raw, err := readBoundedSticker(path)
	if err != nil {
		return nil, media.ErrUnsupportedFormat
	}
	data, err := media.CleanSticker(raw)
	if err != nil {
		return nil, err
	}
	info, err := media.InspectSticker(data)
	if err != nil {
		return nil, err
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	st, err := c.chats.PutSticker(data, info.Width, info.Height, info.Animated, true, time.Now().Unix())
	if err != nil {
		return nil, err
	}
	return map[string]any{"sticker": st}, nil
}

// stickerStub prepara el RetryPayload mínimo de un sticker: conserva medidas,
// animación y cita, y lleva el sha256 (id de biblioteca) en FileSHA256.
func stickerStub(st Sticker, quote *waE2E.ContextInfo) *waE2E.Message {
	msg := &waE2E.StickerMessage{Mimetype: proto.String("image/webp"), Width: proto.Uint32(st.Width), Height: proto.Uint32(st.Height), IsAnimated: proto.Bool(st.Animated)}
	if raw, err := hex.DecodeString(st.ID); err == nil && len(raw) == 32 {
		msg.FileSHA256 = raw
	}
	if quote != nil {
		msg.ContextInfo = quote
	}
	return &waE2E.Message{StickerMessage: msg}
}

func stickerIDFromStub(msg *waE2E.Message) string {
	sticker := msg.GetStickerMessage()
	if sticker == nil || len(sticker.GetFileSHA256()) != 32 {
		return ""
	}
	return hex.EncodeToString(sticker.GetFileSHA256())
}

func buildStickerBody(stub *waE2E.Message, upload whatsmeow.UploadResponse) *waE2E.Message {
	meta := stub.GetStickerMessage()
	if meta == nil {
		return nil
	}
	sticker := &waE2E.StickerMessage{
		URL: proto.String(upload.URL), DirectPath: proto.String(upload.DirectPath), MediaKey: upload.MediaKey,
		FileEncSHA256: upload.FileEncSHA256, FileSHA256: upload.FileSHA256, FileLength: proto.Uint64(upload.FileLength),
		Mimetype: proto.String("image/webp"), Width: meta.Width, Height: meta.Height, IsAnimated: meta.IsAnimated,
		ContextInfo: meta.ContextInfo,
	}
	return &waE2E.Message{StickerMessage: sticker}
}
