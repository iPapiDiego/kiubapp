package waclient

import (
	"context"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
)

func applyVoiceMetadata(message *waE2E.Message, seconds uint32, waveform []byte) {
	message.AudioMessage.PTT = proto.Bool(true)
	message.AudioMessage.Seconds = proto.Uint32(seconds)
	message.AudioMessage.Waveform = append([]byte(nil), waveform...)
}

// sendVoice persists the pending item before upload, including offline and upload failures.
func (c *Client) sendVoice(ctx context.Context, jid types.JID, a protocol.MediaArgs) (any, error) {
	return c.sendMedia(ctx, jid, a)
}
