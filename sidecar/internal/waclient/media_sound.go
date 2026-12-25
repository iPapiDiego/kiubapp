package waclient

import (
	"context"
	"errors"
	"io"
	"os"
	"strings"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/store"
)

// stickerSound devuelve el audio de un sticker, si el descriptor lo trae y es válido.
func stickerSound(source *waE2E.Message) *waE2E.AudioMessage {
	audio := source.GetStickerMessage().GetAudioMessage()
	if audio == nil || !strings.HasPrefix(audio.GetMimetype(), "audio/") || audio.GetFileLength() > uint64(media.MaxItemBytes) {
		return nil
	}
	return audio
}

// soundDownload entrega el audio de un sticker desde la caché privada o lo
// descarga. No pide reenvíos al teléfono: la respuesta solo renueva la imagen.
func (c *Client) soundDownload(ctx context.Context, conn *whatsmeow.Client, chat, id string, source func() (*waE2E.Message, error)) (any, error) {
	descriptor, err := source()
	if err != nil {
		return nil, err
	}
	audio := stickerSound(descriptor)
	if audio == nil {
		return nil, errors.New("unavailable")
	}
	mime := audio.GetMimetype()
	if path, ok := c.media.Get(media.SoundSpace+chat, id, mime); ok {
		info, err := os.Stat(path)
		if err != nil {
			return nil, errors.New("cache unavailable")
		}
		return map[string]any{"path": path, "mime": mime, "size": info.Size()}, nil
	}
	if conn == nil || !conn.IsConnected() {
		return nil, errors.New("unavailable")
	}
	path, size, err := c.media.Download(media.SoundSpace+chat, id, mime, int64(audio.GetFileLength()), func(f *media.LimitedFile) error {
		return conn.DownloadToFile(ctx, audio, f)
	}, nil)
	if err != nil {
		return nil, err
	}
	return map[string]any{"path": path, "mime": mime, "size": size}, nil
}

// carryStickerSound copia el audio en caché al destino de un reenvío. Si sus
// claves ya caducaron y está en caché, las quita para volver a subirlo.
func (c *Client) carryStickerSound(body *waE2E.Message, from types.JID, source store.Message, chat, id string) {
	audio := body.GetStickerMessage().GetAudioMessage()
	if audio == nil {
		return
	}
	cached := c.copyCached(media.SoundSpace+from.String(), source.ID, media.SoundSpace+chat, id, audio.GetMimetype())
	refs, _ := refsOf(&waE2E.Message{AudioMessage: audio})
	if cached && !stillValid(audio.GetDirectPath(), time.Unix(source.Timestamp, 0), time.Now()) {
		refs.strip()
	}
}

// reuploadSound sube desde la caché el audio de un sticker al que se le quitaron las claves.
func (c *Client) reuploadSound(ctx context.Context, m store.Message, body *waE2E.Message, net *forwardNet) error {
	audio := body.GetStickerMessage().GetAudioMessage()
	if audio == nil {
		return nil
	}
	refs, _ := refsOf(&waE2E.Message{AudioMessage: audio})
	if refs.complete() {
		return nil
	}
	path, found := c.media.Get(media.SoundSpace+m.ChatJID, m.ID, audio.GetMimetype())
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
	uploaded, err := net.upload(ctx, data, refs.kind)
	if err != nil {
		return err
	}
	refs.fill(uploaded)
	return c.chats.SaveMedia(m.ChatJID, m.ID, proto.Clone(body).(*waE2E.Message))
}
