package waclient

import (
	"database/sql"
	"errors"
)

func (c *Client) lookupAttachment(chat, clientID string) (any, error) {
	m, err := c.chats.FindClient(clientID)
	if errors.Is(err, sql.ErrNoRows) {
		return map[string]any{"message": nil}, nil
	}
	if err != nil {
		return nil, err
	}
	if m.ChatJID != chat || !m.FromMe || (m.Kind != "image" && m.Kind != "video" && m.Kind != "audio" && m.Kind != "document") {
		return nil, errors.New("operation unavailable")
	}
	return map[string]any{"message": m}, nil
}
