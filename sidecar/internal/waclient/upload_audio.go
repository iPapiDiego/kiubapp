package waclient

import (
	"errors"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/media"
)

// ErrOffline indica que se intentó enviar multimedia sin conexión con WhatsApp.
var ErrOffline = errors.New("not connected")

// applyUploadAudioDuration rellena Seconds si la duración del audio es conocida.
// Devuelve 0 cuando no se puede calcular, para guardar el mensaje sin duración.
func applyUploadAudioDuration(body *waE2E.Message, data []byte, mime string) uint32 {
	if body == nil || body.AudioMessage == nil {
		return 0
	}
	seconds, ok := media.AudioDuration(data, mime)
	if !ok || seconds == 0 {
		return 0
	}
	body.AudioMessage.Seconds = proto.Uint32(seconds)
	return seconds
}
