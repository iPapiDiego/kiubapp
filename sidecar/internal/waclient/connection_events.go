package waclient

import (
	"time"

	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/readingdiag"
)

// Start publica el estado inicial y reconecta una sesión existente.
func (c *Client) Start() {
	parent, finish, ok := c.startOperation()
	if !ok {
		return
	}
	c.setState("starting")
	c.startLocalLIDRecovery()
	c.refreshMutes()
	if !c.client.hasDevice() {
		c.setState("unpaired")
		finish()
		return
	}
	c.setState("connecting")
	initialClient := c.client
	go func() {
		defer finish()
		if initialClient.connect(parent) != nil && parent.Err() == nil {
			c.setState("disconnected")
			c.emitError("connect_failed", "Connection failed")
		}
	}()
}
func (c *Client) onEvent(event any) {
	c.mu.Lock()
	epoch := c.eventEpoch
	c.mu.Unlock()
	c.onConnectionEvent(epoch, event)
}

// Connection epochs reject callbacks queued by a disconnected account.
func (c *Client) onConnectionEvent(epoch uint64, event any) {
	if loggedOut, ok := event.(*events.LoggedOut); ok && (!loggedOut.OnConnect || loggedOut.Reason.IsLoggedOut()) {
		_ = c.beginLogoutForEpoch(true, epoch, func(error) {})
		return
	}
	c.mu.Lock()
	if c.closing || epoch != c.eventEpoch {
		c.mu.Unlock()
		return
	}
	_, finish, ok := c.operations.start()
	c.mu.Unlock()
	if !ok {
		return
	}
	defer finish()
	if _, ok := event.(*events.LoggedOut); ok {
		c.setState("disconnected")
		return
	}
	if v, ok := event.(*events.PushNameSetting); ok && v.Action != nil {
		c.mu.Lock()
		c.profileName = v.Action.GetName()
		c.mu.Unlock()
	}
	if _, ok := event.(*events.PushNameSetting); ok {
		// Sin nombre visible SendPresence fallaba; se repite fuera del manejador.
		c.retryPresence()
	}
	c.invalidatePictureEvent(event)
	c.forgetGroups(event)
	if c.syncer != nil {
		c.syncer.Handle(event)
	}
	switch event.(type) {
	case *events.Connected:
		if c.readingDiag != nil {
			c.readingDiag.Log(readingdiag.Event{Source: "conexion", Kind: "v1"})
		}
		c.setState("connected")
		c.refreshMutes()
		c.resetNameLookup()
		c.startRecovery()
		c.startHistoryTicker()
		c.drainHistory()
	case *events.Message:
		c.noteHistoryNotification(event.(*events.Message))
	case *events.HistorySync:
		c.setState(c.State())
	case *events.Disconnected:
		cutForwardBatches()
		c.setState("disconnected")
	case *events.PairSuccess:
		if c.chats != nil {
			_ = c.chats.MarkHistoryLinked(time.Now())
			c.markAccountEpochBestEffort()
		}
		c.emit("paired", map[string]any{})
		c.setState("connecting")
	}
}
func (c *Client) emitError(code, message string) {
	c.emit("error", map[string]any{"code": code, "message": message})
}
