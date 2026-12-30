package waclient

import (
	"errors"

	"whatsapp-app/sidecar/internal/backup"
)

// AccountEpoch belongs to the currently open account and is unavailable during logout.
func (c *Client) AccountEpoch() (string, error) {
	ctx, done, ok := c.startOperation()
	if !ok {
		return "", errors.New("operation unavailable")
	}
	defer done()
	if ctx.Err() != nil || c.chats == nil {
		return "", errors.New("operation unavailable")
	}
	epoch, err := c.chats.AccountEpoch()
	if err != nil {
		return "", err
	}
	if c.dataDir != "" {
		_ = backup.MarkAccount(c.dataDir, epoch)
	}
	return epoch, nil
}
