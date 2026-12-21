package waclient

import (
	"context"
	"strings"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

func applyVoiceMetadata(message *waE2E.Message, seconds uint32, waveform []byte) {
	message.AudioMessage.PTT = proto.Bool(true)
	message.AudioMessage.Seconds = proto.Uint32(seconds)
	message.AudioMessage.Waveform = append([]byte(nil), waveform...)
}

// sendVoice persists the pending item before upload, including offline and upload failures.
func (c *Client) sendVoice(ctx context.Context, jid types.JID, a protocol.MediaArgs) (any, error) {
	if old, err := c.chats.FindClient(*a.ClientID); err == nil {
		return map[string]any{"message": old}, nil
	}
	id := strings.ToUpper(strings.ReplaceAll(*a.ClientID, "-", ""))
	own := ""
	if cli := c.currentWA(); cli != nil && cli.Store != nil {
		own = cli.Store.GetJID().ToNonAD().String()
	}
	pending := "pending"
	item := store.Message{ID: id, ChatJID: jid.String(), SenderJID: own, SenderName: "Tú", FromMe: true,
		Timestamp: time.Now().Unix(), Kind: "voice", Media: &store.Media{MIME: "audio/ogg; codecs=opus", Duration: *a.Seconds, FileName: "Nota de voz.ogg"},
		Reactions: []store.Reaction{}, ClientID: *a.ClientID, Status: &pending}
	if err := c.chats.PutMessage(item); err != nil {
		return nil, err
	}
	c.emit("message_upsert", map[string]any{"message": item})
	result, err := c.sendMedia(ctx, jid, a)
	if err != nil {
		if failed, updateErr := c.chats.UpdateMessageStatus(jid.String(), id, "failed"); updateErr == nil {
			c.emit("message_upsert", map[string]any{"message": failed})
		}
	}
	return result, err
}
