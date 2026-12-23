package waclient

import (
	"context"
	"errors"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
)

// presenceConnection aísla la red de presencia para poder probarla sin WhatsApp.
type presenceConnection interface {
	isConnected() bool
	sendPresence(context.Context, types.Presence) error
	subscribePresence(context.Context, types.JID) error
	lidFor(context.Context, types.JID) types.JID
}

func (w *whatsmeowConnection) sendPresence(ctx context.Context, state types.Presence) error {
	return w.client.SendPresence(ctx, state)
}
func (w *whatsmeowConnection) subscribePresence(ctx context.Context, jid types.JID) error {
	return w.client.SubscribePresence(ctx, jid)
}
func (w *whatsmeowConnection) lidFor(ctx context.Context, pn types.JID) types.JID {
	if w.client.Store.LIDs == nil {
		return types.JID{}
	}
	lid, err := w.client.Store.LIDs.GetLIDForPN(ctx, pn)
	if err != nil {
		return types.JID{}
	}
	return lid.ToNonAD()
}

// configureDelivery pide al teléfono los mensajes que no se pudieron descifrar,
// sin depender solo de que el remitente los reenvíe.
func configureDelivery(cli *whatsmeow.Client) {
	cli.AutomaticMessageRerequestFromPhone = true
}

func (c *Client) presenceConn() (presenceConnection, bool) {
	c.mu.Lock()
	current := c.client
	c.mu.Unlock()
	conn, ok := current.(presenceConnection)
	return conn, ok && conn.isConnected()
}

// SetPresence publica la disponibilidad propia solo cuando la app lo decide.
func (c *Client) SetPresence(available bool) error {
	parent, finish, ok := c.startOperation()
	if !ok {
		return errors.New("operation unavailable")
	}
	defer finish()
	c.wantPresence(available)
	return c.setPresence(parent, available)
}

// wantPresence anota lo pedido por la app, aunque el envío falle.
func (c *Client) wantPresence(available bool) {
	c.mu.Lock()
	c.wantAvailable = available
	c.mu.Unlock()
}

// retryPresence repite la disponibilidad que la app pidió y sigue queriendo.
func (c *Client) retryPresence() {
	c.mu.Lock()
	wanted := c.wantAvailable
	c.mu.Unlock()
	if !wanted {
		return
	}
	ctx, finish, ok := c.startOperation()
	if !ok {
		return
	}
	go func() {
		defer finish()
		_ = c.setPresence(ctx, true)
	}()
}

// setPresence repite la suscripción al volver a estar disponible: WhatsApp solo
// informa a quien está en línea y olvida las suscripciones al reconectar.
func (c *Client) setPresence(parent context.Context, available bool) error {
	conn, ok := c.presenceConn()
	if !ok {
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
	if available {
		// Un reintento no puede adelantar a una retirada posterior.
		c.mu.Lock()
		wanted := c.wantAvailable
		c.mu.Unlock()
		if !wanted {
			return nil
		}
	}
	if err := conn.sendPresence(ctx, state); err != nil {
		return err
	}
	if available {
		// La disponibilidad ya salió; un fallo aquí se reintenta al elegir el chat.
		_ = c.subscribeWatched(ctx, conn)
	} else if c.syncer != nil {
		c.syncer.ForgetOnline()
	}
	return nil
}

// watchPresence recuerda el chat directo abierto y lo suscribe. Solo se sigue
// uno: suscribir los visibles multiplicaría peticiones sin que el usuario lo pida.
func (c *Client) watchPresence(parent context.Context, jid types.JID) error {
	if jid.Server != types.DefaultUserServer && jid.Server != types.HiddenUserServer {
		return nil
	}
	c.mu.Lock()
	c.watched = jid
	c.mu.Unlock()
	conn, ok := c.presenceConn()
	if !ok {
		return errors.New("unavailable")
	}
	ctx, cancel := context.WithTimeout(parent, 15*time.Second)
	defer cancel()
	c.presenceMu.Lock()
	defer c.presenceMu.Unlock()
	return c.subscribeWatched(ctx, conn)
}

// subscribeWatched usa el LID cuando se conoce: es la dirección con la que
// WhatsApp identifica hoy a los usuarios y a la que va ligado el token de privacidad.
func (c *Client) subscribeWatched(ctx context.Context, conn presenceConnection) error {
	c.mu.Lock()
	jid := c.watched
	c.mu.Unlock()
	if jid.IsEmpty() {
		return nil
	}
	if jid.Server == types.DefaultUserServer {
		if lid := conn.lidFor(ctx, jid); !lid.IsEmpty() {
			jid = lid
		}
	}
	return conn.subscribePresence(ctx, jid)
}

// BeginSetPresence mantiene la red fuera del lector NDJSON.
func (c *Client) BeginSetPresence(available bool, done func(error)) {
	ctx, finish, ok := c.startOperation()
	if !ok {
		done(errors.New("operation unavailable"))
		return
	}
	// Se anota en el lector NDJSON para conservar el orden de las órdenes.
	c.wantPresence(available)
	go func() { defer finish(); done(c.setPresence(ctx, available)) }()
}
