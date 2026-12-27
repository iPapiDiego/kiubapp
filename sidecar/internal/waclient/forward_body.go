package waclient

import (
	"errors"
	"strconv"
	"strings"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
	syncer "whatsapp-app/sidecar/internal/sync"
)

// reuseAge es lo que se da por vivo un archivo subido sin fecha de caducidad.
const reuseAge = 14 * 24 * time.Hour

// fileRefs apunta a las claves de un archivo dentro de un mensaje.
type fileRefs struct {
	url, direct **string
	key, enc    *[]byte
	sha         *[]byte
	length      **uint64
	kind        whatsmeow.MediaType
}

func refsOf(m *waE2E.Message) (fileRefs, bool) {
	switch {
	case m.GetImageMessage() != nil:
		x := m.ImageMessage
		return fileRefs{&x.URL, &x.DirectPath, &x.MediaKey, &x.FileEncSHA256, &x.FileSHA256, &x.FileLength, whatsmeow.MediaImage}, true
	case m.GetStickerMessage() != nil:
		x := m.StickerMessage
		return fileRefs{&x.URL, &x.DirectPath, &x.MediaKey, &x.FileEncSHA256, &x.FileSHA256, &x.FileLength, whatsmeow.MediaImage}, true
	case m.GetVideoMessage() != nil:
		x := m.VideoMessage
		return fileRefs{&x.URL, &x.DirectPath, &x.MediaKey, &x.FileEncSHA256, &x.FileSHA256, &x.FileLength, whatsmeow.MediaVideo}, true
	case m.GetAudioMessage() != nil:
		x := m.AudioMessage
		return fileRefs{&x.URL, &x.DirectPath, &x.MediaKey, &x.FileEncSHA256, &x.FileSHA256, &x.FileLength, whatsmeow.MediaAudio}, true
	case m.GetDocumentMessage() != nil:
		x := m.DocumentMessage
		return fileRefs{&x.URL, &x.DirectPath, &x.MediaKey, &x.FileEncSHA256, &x.FileSHA256, &x.FileLength, whatsmeow.MediaDocument}, true
	}
	return fileRefs{}, false
}

// complete indica si el mensaje ya lleva todas las claves de un archivo subido.
func (r fileRefs) complete() bool {
	return *r.direct != nil && **r.direct != "" && len(*r.key) > 0 && len(*r.enc) > 0 && len(*r.sha) > 0 && *r.length != nil
}

// strip quita las claves caducadas: sin ellas el envío vuelve a subir el archivo.
func (r fileRefs) strip() {
	*r.url, *r.direct, *r.key, *r.enc = nil, nil, nil, nil
}

func (r fileRefs) fill(u whatsmeow.UploadResponse) {
	*r.url, *r.direct, *r.key, *r.enc, *r.sha, *r.length = &u.URL, &u.DirectPath, u.MediaKey, u.FileEncSHA256, u.FileSHA256, &u.FileLength
}

// stillValid usa la caducidad que trae la ruta (oe, en hexadecimal) y, si no la
// trae, la antigüedad del mensaje original.
func stillValid(direct string, sent, now time.Time) bool {
	if _, query, ok := strings.Cut(direct, "?"); ok {
		for _, pair := range strings.Split(query, "&") {
			if value, found := strings.CutPrefix(pair, "oe="); found {
				if until, err := strconv.ParseInt(value, 16, 64); err == nil {
					return time.Unix(until, 0).After(now.Add(time.Hour))
				}
			}
		}
	}
	return now.Sub(sent) < reuseAge
}

var errNotForwardable = errors.New("message cannot be forwarded")

// forwardable limita los tipos: nunca ver una vez, eliminados, llamadas ni los no compatibles.
func forwardable(m store.Message) bool {
	if m.ViewOnce {
		return false
	}
	switch m.Kind {
	case "text":
		return m.Text != nil && *m.Text != ""
	case "image", "video", "audio", "voice", "document", "sticker":
		return m.Media != nil
	}
	return false
}

// mediaCopy clona solo el archivo del descriptor, sin citas, menciones ni secretos ajenos.
func mediaCopy(kind string, source *waE2E.Message, caption *string) (*waE2E.Message, error) {
	switch {
	case (kind == "image") && source.GetImageMessage() != nil:
		x := proto.Clone(source.GetImageMessage()).(*waE2E.ImageMessage)
		x.ContextInfo, x.Caption = nil, caption
		return &waE2E.Message{ImageMessage: x}, nil
	case kind == "video" && source.GetVideoMessage() != nil:
		x := proto.Clone(source.GetVideoMessage()).(*waE2E.VideoMessage)
		x.ContextInfo, x.Caption = nil, caption
		return &waE2E.Message{VideoMessage: x}, nil
	case (kind == "audio" || kind == "voice") && source.GetAudioMessage() != nil:
		x := proto.Clone(source.GetAudioMessage()).(*waE2E.AudioMessage)
		x.ContextInfo = nil
		return &waE2E.Message{AudioMessage: x}, nil
	case kind == "document" && source.GetDocumentMessage() != nil:
		x := proto.Clone(source.GetDocumentMessage()).(*waE2E.DocumentMessage)
		x.ContextInfo, x.Caption = nil, caption
		return &waE2E.Message{DocumentMessage: x}, nil
	case kind == "sticker" && source.GetStickerMessage() != nil:
		x := proto.Clone(source.GetStickerMessage()).(*waE2E.StickerMessage)
		x.ContextInfo = nil
		if audio := x.GetAudioMessage(); audio != nil {
			audio.ContextInfo = nil
		}
		return &waE2E.Message{StickerMessage: x}, nil
	}
	return nil, errNotForwardable
}

// textCopy conserva la tarjeta de enlace que el mensaje ya traía; no visita nada.
func textCopy(m store.Message, thumb []byte) *waE2E.Message {
	body := &waE2E.ExtendedTextMessage{Text: proto.String(*m.Text)}
	if matched := syncer.ForwardLink(*m.Text, m.Link); matched != "" {
		body.MatchedText = proto.String(matched)
		body.Title = proto.String(m.Link.Title)
		body.Description = proto.String(m.Link.Description)
		body.JPEGThumbnail = thumb
		if m.Link.Width > 0 && m.Link.Height > 0 {
			body.ThumbnailWidth = proto.Uint32(uint32(m.Link.Width))
			body.ThumbnailHeight = proto.Uint32(uint32(m.Link.Height))
		}
	}
	return &waE2E.Message{ExtendedTextMessage: body}
}

// markForwarded pone la marca «Reenviado» con su contador.
func markForwarded(body *waE2E.Message, score uint32) {
	info := &waE2E.ContextInfo{IsForwarded: proto.Bool(true), ForwardingScore: proto.Uint32(score)}
	if body.ExtendedTextMessage != nil {
		body.ExtendedTextMessage.ContextInfo = info
		return
	}
	attachQuotedContext(body, info)
}
