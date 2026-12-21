package waclient

import (
	"context"
	"encoding/base64"
	"errors"

	"github.com/skip2/go-qrcode"
	"go.mau.fi/whatsmeow"
)

// Pair inicia la vinculación y publica sus resultados mediante eventos.
func (c *Client) Pair(phone string) error {
	c.mu.Lock()
	busy := c.loggingOut
	// Un QR activo se renueva por el canal existente, sin reconectar.
	activeQR := phone == "" && c.pairing
	if activeQR {
		c.pairPhone = ""
	}
	c.mu.Unlock()
	if busy {
		return errors.New("logout in progress")
	}
	if activeQR {
		return nil
	}
	c.stopPair()
	if c.State() == "logged_out" {
		completed := make(chan error, 1)
		if err := c.beginLogout(true, func(err error) { completed <- err }); err != nil {
			return err
		}
		if err := <-completed; err != nil {
			return err
		}
	}
	parent, finish, ok := c.startOperation()
	if !ok {
		return errors.New("logout in progress")
	}
	if c.client.hasDevice() {
		finish()
		return errors.New("pairing unavailable")
	}
	ctx, cancel := context.WithCancel(parent)
	done := make(chan struct{})
	c.mu.Lock()
	if ctx.Err() != nil || c.closing {
		c.mu.Unlock()
		cancel()
		finish()
		return errors.New("logout in progress")
	}
	c.pairing = true
	c.pairPhone = phone
	c.pairCancel = cancel
	c.pairDone = done
	c.mu.Unlock()
	c.setState("pairing")
	go c.runPair(ctx, done, finish)
	return nil
}
func (c *Client) stopPair() {
	c.mu.Lock()
	cancel, done := c.pairCancel, c.pairDone
	c.pairCancel = nil
	c.pairDone = nil
	c.mu.Unlock()
	if cancel != nil {
		select {
		case <-done:
			cancel()
		default:
			cancel()
			c.client.disconnect()
			<-done
		}
	}
}
func (c *Client) runPair(ctx context.Context, done chan struct{}, finish func()) {
	defer finish()
	defer close(done)
	defer func() { c.mu.Lock(); c.pairing = false; c.pairPhone = ""; c.mu.Unlock() }()
	qr, err := c.client.qrChannel(ctx)
	if err != nil {
		c.pairFailed(ctx)
		return
	}
	if err = c.client.connect(ctx); err != nil {
		c.pairFailed(ctx)
		return
	}
	sentPhone := false
	for {
		var item whatsmeow.QRChannelItem
		select {
		case <-ctx.Done():
			return
		case value, ok := <-qr:
			if !ok {
				return
			}
			item = value
		}
		if item.Event == "code" {
			c.mu.Lock()
			phone := c.pairPhone
			c.mu.Unlock()
			if phone != "" {
				if !sentPhone {
					code, e := c.client.pairPhone(ctx, phone)
					if e != nil {
						c.pairFailed(ctx)
						c.client.disconnect()
						return
					}
					c.emit("pair_code", map[string]any{"code": code})
					sentPhone = true
				}
			} else {
				png, e := qrcode.Encode(item.Code, qrcode.Medium, 256)
				if e != nil {
					c.pairFailed(ctx)
					c.client.disconnect()
					return
				}
				c.emit("qr", map[string]any{"png": "data:image/png;base64," + base64.StdEncoding.EncodeToString(png), "expires_in": int(item.Timeout.Seconds())})
			}
		} else if item.Event != "success" {
			c.pairFailed(ctx)
			return
		}
	}
}
func (c *Client) pairFailed(ctx context.Context) {
	if ctx.Err() == nil {
		c.setState("unpaired")
		c.emitError("pair_failed", "Pairing failed")
	}
}
