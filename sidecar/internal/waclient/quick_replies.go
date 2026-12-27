package waclient

import (
	"errors"
	"whatsapp-app/sidecar/internal/store"
)

// QuickReply atiende las frases rápidas privadas bajo la puerta de la cuenta.
func (c *Client) QuickReply(cmd string, input store.QuickReplyInput, ids []string) (any, error) {
	ctx, done, ok := c.startOperation()
	if !ok {
		return nil, errors.New("operation unavailable")
	}
	defer done()
	if ctx.Err() != nil || c.chats == nil {
		return nil, errors.New("operation unavailable")
	}
	switch cmd {
	case "quick_replies_list":
		items, err := c.chats.ListQuickReplies()
		if err != nil {
			return nil, err
		}
		return map[string]any{"items": items}, nil
	case "quick_reply_save":
		item, err := c.chats.SaveQuickReply(input)
		if err != nil {
			return nil, err
		}
		return map[string]any{"item": item}, nil
	case "quick_reply_delete":
		return nil, c.chats.DeleteQuickReply(input.ID)
	case "quick_reply_order":
		return nil, c.chats.OrderQuickReplies(ids)
	default:
		return nil, errors.New("operation unavailable")
	}
}
