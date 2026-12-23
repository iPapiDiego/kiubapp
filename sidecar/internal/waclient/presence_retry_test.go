package waclient

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

// pushNameDouble falla como whatsmeow hasta que llega el nombre visible.
type pushNameDouble struct {
	connection
	mu    sync.Mutex
	named bool
	calls []string
	done  chan struct{}
}

func (d *pushNameDouble) isConnected() bool { return true }
func (d *pushNameDouble) sendPresence(_ context.Context, state types.Presence) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if !d.named {
		return whatsmeow.ErrNoPushName
	}
	d.calls = append(d.calls, "presence:"+string(state))
	return nil
}
func (d *pushNameDouble) subscribePresence(_ context.Context, jid types.JID) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.calls = append(d.calls, "subscribe:"+jid.String())
	if d.done != nil {
		close(d.done)
		d.done = nil
	}
	return nil
}
func (d *pushNameDouble) lidFor(context.Context, types.JID) types.JID { return types.JID{} }
func (d *pushNameDouble) snapshot() []string {
	d.mu.Lock()
	defer d.mu.Unlock()
	return append([]string(nil), d.calls...)
}

func retryClient(d *pushNameDouble) *Client {
	c := watchClient(&presenceDouble{})
	c.client = d
	return c
}

func arrivePushName(c *Client, d *pushNameDouble) {
	d.mu.Lock()
	d.named = true
	d.mu.Unlock()
	c.onConnectionEvent(c.eventEpoch, &events.PushNameSetting{})
}

func TestPushNameRepeatsWantedPresence(t *testing.T) {
	done := make(chan struct{})
	d := &pushNameDouble{done: done}
	c := retryClient(d)
	c.mu.Lock()
	c.watched = watchedPN
	c.mu.Unlock()
	if err := c.SetPresence(true); !errors.Is(err, whatsmeow.ErrNoPushName) {
		t.Fatalf("err = %v", err)
	}
	arrivePushName(c, d)
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("presence not repeated")
	}
	<-c.operations.block()
	got := d.snapshot()
	if len(got) != 2 || got[0] != "presence:available" || got[1] != "subscribe:"+watchedPN.String() {
		t.Fatalf("calls = %v", got)
	}
}

func TestPushNameDoesNotInventAvailability(t *testing.T) {
	for name, forget := range map[string]func(*Client){
		"nunca pedida": func(*Client) {},
		"retirada":     func(c *Client) { _ = c.SetPresence(true); _ = c.SetPresence(false) },
		"desconexión":  func(c *Client) { _ = c.SetPresence(true); c.setState("disconnected") },
		"sesión":       func(c *Client) { _ = c.SetPresence(true); c.setState("logged_out") },
	} {
		d := &pushNameDouble{}
		c := retryClient(d)
		forget(c)
		arrivePushName(c, d)
		<-c.operations.block()
		if got := d.snapshot(); len(got) != 0 {
			t.Fatalf("%s: calls = %v", name, got)
		}
	}
}
