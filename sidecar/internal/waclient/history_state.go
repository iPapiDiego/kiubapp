package waclient

// HistoryState indica el nivel de sincronización inicial observado.
func (c *Client) HistoryState() string {
	if c.chats == nil {
		return "missing"
	}
	return c.chats.HistoryState()
}
