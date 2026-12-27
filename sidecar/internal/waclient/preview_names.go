package waclient

import (
	"errors"

	"whatsapp-app/sidecar/internal/store"
)

func (c *Client) latestMessage(jid string) (store.Message, bool) {
	page, err := c.chats.ListMessages(jid, 1, nil)
	if err != nil || len(page.Messages) == 0 {
		return store.Message{}, false
	}
	return page.Messages[len(page.Messages)-1], true
}

func (c *Client) namedChat(chat store.Chat) store.Chat {
	if c.syncer == nil || c.chats == nil {
		return chat
	}
	return c.syncer.RefreshPreviewName(chat, c.latestMessage)
}

// namedUpsert aplica el nombre al chat de un aviso `chat_upsert` sin alterar el original.
func (c *Client) namedUpsert(event string, data any) any {
	payload, ok := data.(map[string]any)
	if !ok || event != "chat_upsert" {
		return data
	}
	chat, ok := payload["chat"].(store.Chat)
	if !ok {
		return data
	}
	named := make(map[string]any, len(payload))
	for key, value := range payload {
		named[key] = value
	}
	named["chat"] = c.namedChat(chat)
	return named
}

// Chats devuelve la página de chats almacenados localmente.
func (c *Client) Chats(q store.Query) (store.Page, error) {
	_, finish, ok := c.startOperation()
	if !ok {
		return store.Page{}, errors.New("operation unavailable")
	}
	defer finish()
	page, err := c.chats.List(q)
	for i := range page.Chats {
		page.Chats[i] = c.namedChat(page.Chats[i])
	}
	if err != nil {
		return page, err
	}
	return store.LimitChatReply(page, q)
}
