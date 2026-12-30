package waclient

import (
	"context"
	"errors"
	"time"
)

// ErrLogoutTimeout indica que venció el plazo de cierre remoto; lo local sí se borró.
var ErrLogoutTimeout = errors.New("logout timeout")

// ErrRemoteLogout indica que WhatsApp no confirmó el cierre; lo local sí se borró.
var ErrRemoteLogout = errors.New("remote logout unconfirmed")
var ErrLogoutBusy = errors.New("logout in progress")
var ErrLocalDelete = errors.New("local session deletion failed")

// La suma de los plazos queda por debajo de los 30 s que espera Rust.
const logoutTimeout = 10 * time.Second
const localDeleteTimeout = 5 * time.Second
const logoutDrainTimeout = 3 * time.Second

// BeginLogout ejecuta el cierre sin bloquear el lector de órdenes.
func (c *Client) BeginLogout(done func(error)) error {
	return c.beginLogout(false, done)
}
func (c *Client) beginLogout(remote bool, done func(error)) error {
	return c.beginLogoutForEpoch(remote, 0, done)
}
func (c *Client) beginLogoutForEpoch(remote bool, epoch uint64, done func(error)) error {
	c.mu.Lock()
	if c.loggingOut || c.closing || (epoch != 0 && epoch != c.eventEpoch) {
		c.mu.Unlock()
		return ErrLogoutBusy
	}
	c.loggingOut = true
	c.operations.block()
	c.wg.Add(1)
	c.mu.Unlock()
	c.invalidateAvatarSession()
	c.emit("avatar_clear", nil)
	if remote {
		c.setState("logged_out")
	}
	go func() {
		defer c.wg.Done()
		// Una operación lenta no impide cerrar: purgeLocalData repite el borrado.
		_ = c.operations.stop(logoutDrainTimeout)
		c.stopPair()
		var err error
		if remote {
			err = c.remoteLogout()
		} else {
			err = c.logout(logoutTimeout)
		}
		c.operations.reopen()
		c.emit("avatar_reopen", nil)
		c.mu.Lock()
		c.loggingOut = false
		closing := c.closing
		c.mu.Unlock()
		if !remote && !closing && errors.Is(err, ErrLocalDelete) {
			c.resumeAfterFailedLogout()
		}
		done(err)
	}()
	return nil
}

// resumeAfterFailedLogout reconecta la sesión que no se pudo borrar.
func (c *Client) resumeAfterFailedLogout() {
	if c.client.hasDevice() {
		c.Start()
		return
	}
	c.setState("disconnected")
}

// logout cierra en WhatsApp y borra en local; el borrado ocurre aunque la red falle.
func (c *Client) logout(timeout time.Duration) error {
	c.linkPreviews.Clear()
	c.stopPair()
	if c.syncer != nil {
		c.syncer.ClearPresence()
	}
	var remoteErr error
	if c.client.hasDevice() {
		ctx, cancel := context.WithTimeout(c.ctx, timeout)
		err := c.client.logout(ctx)
		if errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded) {
			remoteErr = ErrLogoutTimeout
		} else if err != nil {
			remoteErr = ErrRemoteLogout
		}
		cancel()
	}
	c.client.disconnect()
	if remoteErr != nil {
		// Otro contexto: el de red puede haber vencido.
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), localDeleteTimeout)
		cleanupErr := c.client.deleteDevice(cleanupCtx)
		cleanupCancel()
		if cleanupErr != nil {
			return ErrLocalDelete
		}
	}
	if err := c.purgeLocalData(true); err != nil {
		return err
	}
	c.replaceConnection()
	c.resetAccountMemory()
	c.setState("logged_out")
	c.flushUnread()
	return remoteErr
}
