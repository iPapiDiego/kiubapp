package waclient

import (
	"context"
	"errors"
	"go.mau.fi/whatsmeow/types"
	"time"
)

// SetPresence publica la disponibilidad propia solo cuando la app lo decide.
func (c *Client) SetPresence(available bool) error {
	parent, finish, ok := c.startOperation()
	if !ok {
		return errors.New("operation unavailable")
	}
	defer finish()
	return c.setPresence(parent, available)
}
func (c *Client) setPresence(parent context.Context, available bool) error {
	c.mu.Lock()
	current := c.client
	c.mu.Unlock()
	conn, ok := current.(*whatsmeowConnection)
	if !ok || !conn.client.IsConnected() {
		return errors.New("unavailable")
	}
	state := types.PresenceUnavailable
	if available {
		state = types.PresenceAvailable
	}
	ctx, cancel := context.WithTimeout(parent, 15*time.Second)
	defer cancel()
	c.presenceMu.Lock()
	defer c.presenceMu.Unlock()
	return conn.client.SendPresence(ctx, state)
}

// BeginSetPresence mantiene la red fuera del lector NDJSON.
func (c *Client) BeginSetPresence(available bool, done func(error)) {
	ctx, finish, ok := c.startOperation()
	if !ok {
		done(errors.New("operation unavailable"))
		return
	}
	go func() { defer finish(); done(c.setPresence(ctx, available)) }()
}
