package waclient

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"golang.org/x/sys/unix"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

const (
	statusPhotoFileLimit = 64 << 20
	statusPhotoTimeout   = 3 * time.Minute
)

// readStatusPhotoFile lee la copia privada elegida por Rust sin confiar en la
// extensión: el contenido lo valida PrepareStatusPhoto.
func readStatusPhotoFile(path string) ([]byte, error) {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path {
		return nil, ErrInvalidArgs
	}
	fd, err := unix.Open(path, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return nil, errors.New("file unavailable")
	}
	f := os.NewFile(uintptr(fd), "status-photo")
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return nil, errors.New("file unavailable")
	}
	if info.Size() < 1 {
		return nil, media.ErrUnsupportedFormat
	}
	if info.Size() > statusPhotoFileLimit {
		return nil, media.ErrTooLarge
	}
	data, err := io.ReadAll(io.LimitReader(f, statusPhotoFileLimit+1))
	if err != nil {
		return nil, errors.New("file unavailable")
	}
	if len(data) > statusPhotoFileLimit {
		return nil, media.ErrTooLarge
	}
	return data, nil
}

// postStatusPhoto publica una foto ya limpia como estado propio; el id derivado
// del client_id hace idempotente un reintento.
func (c *Client) postStatusPhoto(ctx context.Context, a protocol.F5Args, net *mediaNet) (any, error) {
	if a.ClientID == nil || a.Path == nil {
		return nil, ErrInvalidArgs
	}
	id := mediaMessageID(*a.ClientID)
	own := types.JID{}
	if net != nil {
		own = net.own.ToNonAD()
	} else if cli := c.currentWA(); cli != nil && cli.Store != nil {
		own = cli.Store.GetJID().ToNonAD()
	}
	if own.IsEmpty() {
		if net == nil {
			return nil, ErrOffline
		}
		return nil, ErrInvalidArgs
	}
	if _, _, err := c.chats.Status(own.String(), id); err == nil {
		return map[string]any{}, nil
	}
	if net == nil {
		return nil, ErrOffline
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	opCtx, cancel := context.WithTimeout(ctx, statusPhotoTimeout)
	defer cancel()
	raw, err := readStatusPhotoFile(*a.Path)
	if err != nil {
		return nil, err
	}
	clean, err := media.PrepareStatusPhoto(raw)
	if err != nil {
		return nil, err
	}
	if opCtx.Err() != nil {
		return nil, opCtx.Err()
	}
	upload, err := net.upload(opCtx, clean, whatsmeow.MediaImage)
	if err != nil {
		return nil, err
	}
	var caption *string
	if a.Caption != nil && *a.Caption != "" {
		caption = proto.String(*a.Caption)
	}
	width, height := media.ImageDimensions(clean)
	image := &waE2E.ImageMessage{
		URL: proto.String(upload.URL), DirectPath: proto.String(upload.DirectPath), MediaKey: upload.MediaKey,
		FileEncSHA256: upload.FileEncSHA256, FileSHA256: upload.FileSHA256, FileLength: proto.Uint64(upload.FileLength),
		Mimetype: proto.String("image/jpeg"), Caption: caption,
	}
	if width > 0 && height > 0 {
		image.Width, image.Height = proto.Uint32(width), proto.Uint32(height)
	}
	if preview := media.Thumbnail(clean); preview != nil {
		if thumb, e := base64.StdEncoding.DecodeString(strings.TrimPrefix(*preview, "data:image/jpeg;base64,")); e == nil && len(thumb) > 0 {
			image.JPEGThumbnail = thumb
		}
	}
	body := &waE2E.Message{ImageMessage: image}
	resp, err := net.send(opCtx, types.StatusBroadcastJID, body, whatsmeow.SendRequestExtra{ID: id, Timeout: 20 * time.Second})
	if err != nil {
		return nil, err
	}
	timestamp := resp.Timestamp
	if timestamp.IsZero() {
		timestamp = time.Now()
	}
	item := store.StatusItem{ID: id, Kind: "image", Text: caption, Timestamp: timestamp.Unix(), Viewed: true,
		Media: &store.Media{MIME: "image/jpeg", Size: uint64(len(clean)), Width: width, Height: height, HasThumb: len(image.JPEGThumbnail) > 0}}
	source, err := proto.Marshal(body)
	if err != nil {
		return nil, err
	}
	if err = c.chats.PutStatus(own.String(), "Tú", item, source, time.Now()); err != nil {
		return nil, err
	}
	c.emit("status_update", map[string]any{})
	return map[string]any{}, nil
}

func (c *Client) statusPrivacy(ctx context.Context, cli *whatsmeow.Client) (any, error) {
	options, err := cli.GetStatusPrivacy(ctx)
	if err != nil {
		return nil, err
	}
	kind := string(types.StatusPrivacyTypeContacts)
	count := 0
	if len(options) > 0 {
		if options[0].Type != "" {
			kind = string(options[0].Type)
		}
		if options[0].Type != types.StatusPrivacyTypeContacts {
			count = len(options[0].List)
		}
	}
	return map[string]any{"type": kind, "count": count}, nil
}

func (c *Client) deleteOwnStatus(ctx context.Context, own types.JID, id string, send func(context.Context, types.JID, *waE2E.Message, ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error)) (any, error) {
	if _, _, err := c.chats.Status(own.String(), id); err != nil {
		return nil, errNotAllowed
	}
	body := &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type: waE2E.ProtocolMessage_REVOKE.Enum(),
		Key:  &waCommon.MessageKey{FromMe: proto.Bool(true), ID: proto.String(id), RemoteJID: proto.String(types.StatusBroadcastJID.String())},
	}}
	if _, err := send(ctx, types.StatusBroadcastJID, body, whatsmeow.SendRequestExtra{Timeout: 20 * time.Second}); err != nil {
		return nil, err
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err := c.chats.DeleteStatus(own.String(), id); err != nil {
		return nil, err
	}
	if c.media != nil {
		_ = c.media.Remove(own.String(), id)
	}
	c.emit("status_update", map[string]any{})
	return map[string]any{}, nil
}

func (c *Client) deleteStatus(ctx context.Context, cli *whatsmeow.Client, id string) (any, error) {
	if cli == nil || cli.Store == nil {
		return nil, ErrOffline
	}
	own := cli.Store.GetJID().ToNonAD()
	return c.deleteOwnStatus(ctx, own, id, cli.SendMessage)
}
