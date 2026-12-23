package waclient

import (
	"context"
	"errors"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waMmsRetry"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

var ErrMediaGone = errors.New("media gone")
var ErrMediaPhoneUnreachable = errors.New("media phone unreachable")

// phoneSlots limita a dos las peticiones de medios pendientes del teléfono.
var phoneSlots = make(chan struct{}, 2)

// retryMessageInfo identifica el mensaje ante el teléfono. En un chat directo
// recibido, el remitente guardado conserva el direccionamiento original (LID)
// aunque el chat se haya trasladado al número. Los propios no lo conservan.
func retryMessageInfo(chat, sender types.JID, fromMe bool, id types.MessageID) *types.MessageInfo {
	return retryMessageInfoStored(chat, types.JID{}, sender, fromMe, id, nil)
}

// retryMessageInfoStored usa el chat original guardado (LID) o lo resuelve desde el número.
func retryMessageInfoStored(chat, original, sender types.JID, fromMe bool, id types.MessageID, resolveLID func(types.JID) types.JID) *types.MessageInfo {
	group := chat.Server == types.GroupServer
	target := chat
	if !group {
		switch {
		case !original.IsEmpty():
			target = original
		case fromMe && chat.Server == types.DefaultUserServer && resolveLID != nil:
			if lid := resolveLID(chat); !lid.IsEmpty() {
				target = lid
			}
		case !fromMe && sender.Server == types.HiddenUserServer:
			target = sender
		}
	}
	return &types.MessageInfo{MessageSource: types.MessageSource{Chat: target, Sender: sender, IsFromMe: fromMe, IsGroup: group}, ID: id}
}

type mediaRetryClient interface {
	AddEventHandler(whatsmeow.EventHandler) uint32
	RemoveEventHandler(uint32) bool
	SendMediaRetryReceipt(context.Context, *types.MessageInfo, []byte) error
}

// retryMedia pide una ruta nueva al teléfono; el contexto de operación cancela la espera.
func retryMedia(ctx context.Context, cli mediaRetryClient, info *types.MessageInfo, source *waE2E.Message, save func(*waE2E.Message) error) error {
	return retryMediaWith(ctx, cli, info, source, save, whatsmeow.DecryptMediaRetryNotification, 30*time.Second)
}

func retryMediaWith(ctx context.Context, cli mediaRetryClient, info *types.MessageInfo, source *waE2E.Message, save func(*waE2E.Message) error, decode func(*events.MediaRetry, []byte) (*waMmsRetry.MediaRetryNotification, error), timeout time.Duration) error {
	file := downloadable(source)
	if file == nil || len(file.GetMediaKey()) == 0 || info.Chat.Server == types.NewsletterServer {
		return ErrMediaGone
	}
	select {
	case phoneSlots <- struct{}{}:
		defer func() { <-phoneSlots }()
	case <-ctx.Done():
		return ctx.Err()
	}
	eventsCh := make(chan *events.MediaRetry, 16)
	handler := cli.AddEventHandler(func(raw any) {
		// El chat puede llegar como número o LID: la clave autentica la respuesta.
		evt, ok := raw.(*events.MediaRetry)
		if !ok || evt.MessageID != info.ID {
			return
		}
		select {
		case eventsCh <- evt:
		default:
		}
	})
	defer cli.RemoveEventHandler(handler)
	wait, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	if err := cli.SendMediaRetryReceipt(wait, info, file.GetMediaKey()); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return ErrMediaPhoneUnreachable
	}
	for {
		select {
		case <-wait.Done():
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return ErrMediaPhoneUnreachable
		case evt := <-eventsCh:
			result, err := decode(evt, file.GetMediaKey())
			if errors.Is(err, whatsmeow.ErrMediaNotAvailableOnPhone) {
				return ErrMediaGone
			}
			if errors.Is(err, whatsmeow.ErrUnknownMediaRetryError) {
				return ErrMediaPhoneUnreachable
			}
			if err != nil {
				continue // no descifra con esta clave: no es nuestra respuesta
			}
			return applyRetry(result, source, save)
		}
	}
}

// applyRetry guarda la ruta nueva que devolvió el teléfono.
func applyRetry(result *waMmsRetry.MediaRetryNotification, source *waE2E.Message, save func(*waE2E.Message) error) error {
	if result.GetResult() == waMmsRetry.MediaRetryNotification_NOT_FOUND {
		return ErrMediaGone
	}
	if result.GetResult() != waMmsRetry.MediaRetryNotification_SUCCESS || result.GetDirectPath() == "" {
		return ErrMediaPhoneUnreachable
	}
	path := proto.String(result.GetDirectPath())
	switch {
	case source.GetImageMessage() != nil:
		source.ImageMessage.DirectPath = path
	case source.GetVideoMessage() != nil:
		source.VideoMessage.DirectPath = path
	case source.GetAudioMessage() != nil:
		source.AudioMessage.DirectPath = path
	case source.GetDocumentMessage() != nil:
		source.DocumentMessage.DirectPath = path
	case source.GetStickerMessage() != nil:
		source.StickerMessage.DirectPath = path
	default:
		return ErrMediaGone
	}
	return save(source)
}

// channelMediaGone: un canal no tiene teléfono al que pedir el archivo, así que 404 y 410 son definitivos.
func channelMediaGone(chat types.JID, err error) bool {
	return chat.Server == types.NewsletterServer && (errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith404) || errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith410))
}

func mediaExpired(err error) bool {
	return errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith403) || errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith404) || errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith410)
}
