package waclient

import (
	"context"
	"errors"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

// Plazos de la app oficial. editWindow es más corto que whatsmeow.EditWindow (20 min)
// a propósito; el de «eliminar para todos» no lo define whatsmeow.
const (
	editWindow   = 15 * time.Minute
	revokeWindow = 48 * time.Hour
)

var errNotAllowed = errors.New("action not allowed")

// actionNet son las operaciones de red de una acción; nil sin conexión.
type actionNet struct {
	send func(context.Context, types.JID, *waE2E.Message) error
	key  func(chat, sender types.JID, id types.MessageID) *waCommon.MessageKey
	// admin confirma que esta cuenta administra el grupo (group_admin.go).
	admin func(context.Context, types.JID) bool
	// canPin aplica el permiso del grupo para fijar.
	canPin func(context.Context, types.JID) bool
}

// BeginAction atiende las órdenes sobre mensajes fuera del lector NDJSON.
func (c *Client) BeginAction(cmd string, a protocol.ActionArgs, done func(any, error)) {
	parent, finish, ok := c.startOperation()
	if !ok {
		done(nil, errors.New("operation unavailable"))
		return
	}
	go func() {
		defer finish()
		ctx, cancel := context.WithTimeout(parent, 25*time.Second)
		defer cancel()
		done(c.action(ctx, cmd, a, c.actionNet()))
	}()
}

func (c *Client) actionNet() *actionNet {
	cli := c.currentWA()
	if cli == nil || !cli.IsConnected() {
		return nil
	}
	admin := func(ctx context.Context, group types.JID) bool {
		own := []types.JID{cli.Store.GetJID().ToNonAD(), cli.Store.GetLID().ToNonAD()}
		info, err := c.groups.info(ctx, group, cli.GetGroupInfo)
		return err == nil && groupIsAdmin(info, own)
	}
	return &actionNet{
		send: func(ctx context.Context, to types.JID, message *waE2E.Message) error {
			_, err := cli.SendMessage(ctx, to, message)
			return err
		},
		key:   cli.BuildMessageKey,
		admin: admin,
		canPin: func(ctx context.Context, group types.JID) bool {
			// La misma respuesta que usa admin.
			info, err := c.groups.info(ctx, group, cli.GetGroupInfo)
			if err != nil {
				return false
			}
			return groupCanPin(c.people(ctx, cli), info)
		},
	}
}

// groupCanPin: con la información del grupo limitada a administradores (o en un
// grupo de solo avisos) fijar también lo está.
func groupCanPin(p people, info *types.GroupInfo) bool {
	if info == nil || info.IsParent {
		return false
	}
	for _, item := range info.Participants {
		pn, lid := p.ids(item.PhoneNumber, item.LID, item.JID)
		if p.isOwn(pn, lid) {
			return item.IsAdmin || item.IsSuperAdmin || !info.IsLocked && !info.IsAnnounce
		}
	}
	return false
}

func (c *Client) action(ctx context.Context, cmd string, a protocol.ActionArgs, net *actionNet) (any, error) {
	jid, err := types.ParseJID(a.ChatJID)
	if err != nil {
		return nil, err
	}
	jid = c.syncer.Canonical(jid)
	if cmd == "chat_permissions" {
		return c.permissions(ctx, jid, net), nil
	}
	m, err := c.chats.GetMessage(jid.String(), a.MessageID)
	if err != nil {
		return nil, errNotAllowed
	}
	if m.Kind == "system" || (m.Kind == "waiting" && !(cmd == "delete_message" && a.Scope == "me")) {
		return nil, errNotAllowed
	}
	switch cmd {
	case "forward_limit":
		return map[string]any{"max": forwardLimit(m)}, nil
	case "message_info":
		return c.messageInfo(ctx, jid, m, *a.ReadReceipts)
	case "edit_message":
		err = c.editMessage(ctx, jid, m, a.Text, net, time.Now())
	case "delete_message":
		if a.Scope == "me" {
			err = c.deleteForMe(jid, m)
		} else {
			err = c.revoke(ctx, jid, m, net, time.Now())
		}
	case "pin_message":
		err = c.pinMessage(ctx, jid, m, *a.DurationS, net)
	default:
		err = errors.New("unknown command")
	}
	if err != nil {
		return nil, err
	}
	return map[string]any{}, nil
}

func (c *Client) permissions(ctx context.Context, jid types.JID, net *actionNet) map[string]any {
	admin, pin := false, jid.Server != types.GroupServer
	if net != nil && jid.Server == types.GroupServer {
		admin, pin = net.admin(ctx, jid), net.canPin(ctx, jid)
	}
	return map[string]any{"admin": admin, "can_pin": pin}
}

// delivered indica que el mensaje salió de verdad: ni en cola ni fallido.
func delivered(m store.Message) bool {
	return !m.FromMe || m.Status == nil || *m.Status != "pending" && *m.Status != "failed"
}

func within(m store.Message, window time.Duration, now time.Time) bool {
	return now.Sub(time.Unix(m.Timestamp, 0)) < window
}

func senderOf(m store.Message) types.JID {
	if m.FromMe {
		return types.EmptyJID
	}
	sender, err := types.ParseJID(m.SenderJID)
	if err != nil {
		return types.EmptyJID
	}
	return sender
}

func (c *Client) revoke(ctx context.Context, jid types.JID, m store.Message, net *actionNet, now time.Time) error {
	if net == nil || m.Kind == "deleted" || m.Kind == "call" || !delivered(m) || !within(m, revokeWindow, now) {
		return errNotAllowed
	}
	sender := senderOf(m)
	// De otra persona: solo en un grupo que esta cuenta administra.
	if !m.FromMe && (jid.Server != types.GroupServer || sender.IsEmpty() || !net.admin(ctx, jid)) {
		return errNotAllowed
	}
	body := &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_REVOKE.Enum(), Key: net.key(jid, sender, m.ID)}}
	if err := net.send(ctx, jid, body); err != nil {
		return err
	}
	c.syncer.Revoke(jid, m.ID)
	return c.media.Remove(jid.String(), m.ID)
}

// deleteForMe borra solo en este equipo: no se envía app state ni mensaje alguno
// (el formato de ese parche no está confirmado y podría dañar la sincronización).
// Los borrados «para mí» hechos en otro dispositivo sí se aplican (events.DeleteForMe).
func (c *Client) deleteForMe(jid types.JID, m store.Message) error {
	if m.FromMe && m.Status != nil && *m.Status == "pending" {
		return errNotAllowed
	}
	return c.syncer.RemoveForMe(jid, m.ID)
}

func (c *Client) pinMessage(ctx context.Context, jid types.JID, m store.Message, seconds int, net *actionNet) error {
	if net == nil || m.Kind == "deleted" || m.Kind == "call" || !delivered(m) {
		return errNotAllowed
	}
	if jid.Server == types.GroupServer && !net.canPin(ctx, jid) {
		return errNotAllowed
	}
	kind := waE2E.PinInChatMessage_PIN_FOR_ALL
	if seconds == 0 {
		kind = waE2E.PinInChatMessage_UNPIN_FOR_ALL
	}
	sender := senderOf(m)
	body := &waE2E.Message{PinInChatMessage: &waE2E.PinInChatMessage{Key: net.key(jid, sender, m.ID), Type: kind.Enum(), SenderTimestampMS: proto.Int64(time.Now().UnixMilli())}}
	if seconds > 0 {
		body.MessageContextInfo = &waE2E.MessageContextInfo{MessageAddOnDurationInSecs: proto.Uint32(uint32(seconds))}
	}
	if err := net.send(ctx, jid, body); err != nil {
		return err
	}
	return c.syncer.Pin(jid, m.ID, seconds)
}

// editable: texto propio, o el pie de una foto o vídeo propios, dentro de plazo.
func editable(m store.Message, now time.Time) bool {
	if !m.FromMe || m.ViewOnce || !delivered(m) || !within(m, editWindow, now) {
		return false
	}
	switch m.Kind {
	case "text":
		return true
	case "image", "video":
		return m.Caption != nil && *m.Caption != ""
	}
	return false
}
