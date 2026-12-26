package waclient

import (
	"errors"
	"whatsapp-app/sidecar/internal/store"
)

// Draft handles private compose state under the account operation gate.
func (c *Client) Draft(cmd string, draft store.Draft) (any, error) {
	ctx, done, ok := c.startOperation()
	if !ok {
		return nil, errors.New("operation unavailable")
	}
	defer done()
	if ctx.Err() != nil || c.chats == nil {
		return nil, errors.New("operation unavailable")
	}
	switch cmd {
	case "draft_get":
		return c.chats.GetDraft(draft.ChatJID)
	case "draft_put":
		return nil, c.chats.PutDraft(draft)
	case "draft_delete":
		return nil, c.chats.DeleteDraft(draft.ChatJID)
	default:
		return nil, errors.New("operation unavailable")
	}
}
