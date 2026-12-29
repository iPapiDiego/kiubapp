package waclient

import (
	"context"
	"errors"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types/events"
)

// decryptEdit usa el cliente activo y conserva la gestión de claves de whatsmeow.
func (c *Client) decryptEdit(event *events.Message) (*waE2E.Message, error) {
	cli := c.currentWA()
	if cli == nil || cli.Store == nil {
		return nil, errors.New("descifrado no disponible")
	}
	ctx := c.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	return cli.DecryptSecretEncryptedMessage(ctx, event)
}
