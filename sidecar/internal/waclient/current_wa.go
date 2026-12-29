package waclient

import "go.mau.fi/whatsmeow"

func (c *Client) currentWA() *whatsmeow.Client {
	c.mu.Lock()
	defer c.mu.Unlock()
	conn, ok := c.client.(*whatsmeowConnection)
	if !ok {
		return nil
	}
	return conn.client
}
