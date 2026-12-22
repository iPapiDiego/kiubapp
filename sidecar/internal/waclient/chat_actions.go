package waclient

import (
	"context"
	"errors"
	"time"

	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

type appStateSender func(context.Context, appstate.PatchInfo) error

// BeginChat ejecuta una orden de chat fuera del lector NDJSON, sin registrar sus datos.
func (c *Client) BeginChat(cmd string, a protocol.ChatArgs, done func(any, error)) {
	ctx, finish, ok := c.startOperation()
	if !ok {
		done(nil, errors.New("operation unavailable"))
		return
	}
	go func() {
		defer finish()
		var result any
		var err error
		switch cmd {
		case "chat_action":
			result, err = c.chatAction(ctx, a)
		case "chat_info":
			result, err = c.chatInfo(ctx, a.ChatJID)
		case "chat_avatar_full":
			result = map[string]any{"png": c.avatarFull(ctx, a.ChatJID)}
		default:
			err = errors.New("unknown command")
		}
		done(result, err)
	}()
}

func (c *Client) chatAction(parent context.Context, a protocol.ChatArgs) (any, error) {
	jid, err := types.ParseJID(a.ChatJID)
	if err != nil {
		return nil, err
	}
	cli := c.currentWA()
	if cli == nil || !cli.IsConnected() {
		return nil, errors.New("unavailable")
	}
	ctx, cancel := context.WithTimeout(parent, 25*time.Second)
	defer cancel()
	receipts := func(ctx context.Context, batches []*readBatch, chat types.JID) {
		for _, g := range batches {
			for ids := g.ids; len(ids) > 0; {
				n := min(len(ids), 100)
				// La lectura ya está confirmada por app state; un recibo fallido no la revierte.
				if cli.MarkRead(ctx, ids[:n], g.latest, chat, g.sender) != nil {
					return
				}
				ids = ids[n:]
			}
		}
	}
	// Dos parches simultáneos de la misma colección entran en conflicto de versión.
	c.appStateMu.Lock()
	defer c.appStateMu.Unlock()
	return c.applyChatAction(ctx, c.syncer.Canonical(jid), a, cli.SendAppState, receipts)
}

// applyChatAction guarda el cambio solo después de que el servidor lo confirme.
func (c *Client) applyChatAction(ctx context.Context, jid types.JID, a protocol.ChatArgs, send appStateSender, receipts func(context.Context, []*readBatch, types.JID)) (any, error) {
	current, _ := c.chats.Get(jid.String())
	// Se eligen antes de enviar: el evento propio de app state pone el contador a cero.
	var batches []*readBatch
	if a.Action == "mark_read" && current.Unread > 0 {
		var err error
		if batches, _, _, err = c.unreadBatches(jid, current.Unread); err != nil {
			return nil, err
		}
	}
	target := jid
	if cli := c.currentWA(); cli != nil {
		target = appStateJID(ctx, cli.Store, jid)
	}
	patch, apply, err := c.chatPatch(jid, target, current, a)
	if err != nil {
		return nil, err
	}
	if err := send(ctx, patch); err != nil {
		return nil, err
	}
	if len(batches) > 0 {
		receipts(ctx, batches, jid)
	}
	updated, err := c.chats.Update(jid.String(), apply)
	if err != nil {
		return nil, err
	}
	c.emit("chat_upsert", map[string]any{"chat": updated})
	return map[string]any{}, nil
}

// chatPatch construye el parche para target; los datos locales se leen con jid.
func (c *Client) chatPatch(jid, target types.JID, current store.Chat, a protocol.ChatArgs) (appstate.PatchInfo, func(*store.Chat), error) {
	at, key := c.lastMessageKey(jid, current)
	if key != nil {
		key.RemoteJID = proto.String(target.String())
	}
	switch a.Action {
	case "mute", "unmute":
		mute := a.Action == "mute"
		var duration time.Duration
		if mute && a.DurationS != nil {
			duration = time.Duration(*a.DurationS) * time.Second
		}
		var until int64
		if duration > 0 {
			until = time.Now().Add(duration).Unix()
		}
		return appstate.BuildMute(target, mute, duration), func(chat *store.Chat) { chat.SetMute(mute, until) }, nil
	case "pin", "unpin":
		pin := a.Action == "pin"
		return appstate.BuildPin(target, pin), func(chat *store.Chat) { chat.Pinned = pin }, nil
	case "archive", "unarchive":
		archive := a.Action == "archive"
		return appstate.BuildArchive(target, archive, at, key), func(chat *store.Chat) {
			chat.Archived = archive
			// Archivar desfija también en WhatsApp.
			if archive {
				chat.Pinned = false
			}
		}, nil
	case "mark_read", "mark_unread":
		read, seen, started := a.Action == "mark_read", current.Unread, time.Now().Unix()
		return appstate.BuildMarkChatAsRead(target, read, at, key), func(chat *store.Chat) {
			chat.LocalActivity = started
			if read {
				// Conserva lo que llegó mientras se confirmaba.
				chat.Unread = max(chat.Unread-seen, 0)
			} else if chat.Unread == 0 {
				chat.Unread = 1
			}
		}, nil
	}
	return appstate.PatchInfo{}, nil, errors.New("unknown action")
}

// lastMessageKey identifica el último mensaje local; sin él whatsmeow usa la hora actual.
func (c *Client) lastMessageKey(jid types.JID, chat store.Chat) (time.Time, *waCommon.MessageKey) {
	if chat.Last == nil || chat.Last.ID == "" {
		return time.Time{}, nil
	}
	key := &waCommon.MessageKey{RemoteJID: proto.String(jid.String()), FromMe: proto.Bool(chat.Last.FromMe), ID: proto.String(chat.Last.ID)}
	if jid.Server == types.GroupServer && !chat.Last.FromMe {
		m, err := c.chats.GetMessage(jid.String(), chat.Last.ID)
		if err != nil || m.SenderJID == "" {
			return time.Time{}, nil
		}
		key.Participant = proto.String(m.SenderJID)
	}
	return time.Unix(chat.Last.Timestamp, 0), key
}
