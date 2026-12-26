package waclient

import "errors"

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
	return c.chats.AccountEpoch()
}
