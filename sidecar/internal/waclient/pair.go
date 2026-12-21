package waclient

import (
	"context"
	"encoding/base64"
	"errors"

	"github.com/skip2/go-qrcode"
	"go.mau.fi/whatsmeow"
)

// Pair starts a QR or phone pairing attempt, publishing subsequent results as events.
func (c *Client) Pair(phone string) error {
	c.stopPair()
	if c.State() == "logged_out" {
		c.client.Disconnect()
		c.client = whatsmeow.NewClient(c.container.NewDevice(), nil)
		c.configureClient()
	}
	if c.client.Store.ID != nil {
		return errors.New("pairing unavailable")
	}
	ctx, cancel := context.WithCancel(c.ctx)
	done := make(chan struct{})
	c.mu.Lock()
	c.pairing = true
	c.pairCancel = cancel
	c.pairDone = done
	c.wg.Add(1)
	c.mu.Unlock()
	c.setState("pairing")
	go c.runPair(ctx, done, phone)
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
			c.client.Disconnect()
			<-done
		}
	}
}
func (c *Client) runPair(ctx context.Context, done chan struct{}, phone string) {
	defer c.wg.Done()
	defer close(done)
	defer func() { c.mu.Lock(); c.pairing = false; c.mu.Unlock() }()
	qr, err := c.client.GetQRChannel(ctx)
	if err != nil {
		c.pairFailed(ctx)
		return
	}
	if err = c.client.ConnectContext(ctx); err != nil {
		c.pairFailed(ctx)
		return
	}
	sentPhone := false
	for item := range qr {
		if ctx.Err() != nil {
			return
		}
		if item.Event == "code" {
			if phone != "" {
				if !sentPhone {
					code, e := c.client.PairPhone(ctx, phone, true, whatsmeow.PairClientChrome, "Chrome (Linux)")
					if e != nil {
						c.pairFailed(ctx)
						c.client.Disconnect()
						return
					}
					c.emit("pair_code", map[string]any{"code": code})
					sentPhone = true
				}
			} else {
				png, e := qrcode.Encode(item.Code, qrcode.Medium, 256)
				if e != nil {
					c.pairFailed(ctx)
					c.client.Disconnect()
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
