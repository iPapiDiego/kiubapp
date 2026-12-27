package waclient

import (
	"context"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"github.com/skip2/go-qrcode"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"strconv"
	"strings"
	"time"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

var ErrUnsupported = errors.New("unsupported")

type community struct {
	JID             string           `json:"jid"`
	Name            string           `json:"name"`
	AvatarAvailable bool             `json:"avatar_available"`
	Groups          []communityGroup `json:"groups"`
	MemberCount     int              `json:"member_count"`
}
type communityGroup struct {
	JID            string      `json:"jid"`
	Name           string      `json:"name"`
	Last           *store.Last `json:"last"`
	IsAnnouncement bool        `json:"is_announcement"`
}

// F5 implementa las operaciones disponibles del perfil y estados.
func (c *Client) F5(cmd string, a protocol.F5Args) (any, error) {
	if cmd == "profile_set_photo" {
		return nil, ErrUnsupported
	}
	parent, finish, ok := c.startOperation()
	if !ok {
		return nil, errors.New("operation unavailable")
	}
	defer finish()
	return c.f5Operation(parent, cmd, a)
}
func (c *Client) f5Operation(parent context.Context, cmd string, a protocol.F5Args) (any, error) {
	switch cmd {
	case "communities_list":
		if a.LocalOnly != nil && *a.LocalOnly {
			return c.localCommunities()
		}
	case "profile_set_photo":
		return nil, ErrUnsupported
	case "statuses_list":
		return c.chats.Statuses(time.Now())
	case "calls_list":
		return c.chats.Calls(a.Before, *a.Limit)
	case "calls_chat":
		jid, err := types.ParseJID(*a.JID)
		if err != nil {
			return nil, err
		}
		return c.chats.ChatCalls(c.syncer.Canonical(jid).String())
	}
	cli := c.currentWA()
	if cli == nil || !cli.IsConnected() || cli.Store == nil {
		return nil, ErrOffline
	}
	ctx, cancel := context.WithTimeout(parent, 25*time.Second)
	defer cancel()
	own := cli.Store.GetJID().ToNonAD()
	empty := map[string]any{}
	switch cmd {
	case "profile_get":
		return c.profile(ctx, cli, own)
	case "profile_set_name":
		if err := cli.SendAppState(ctx, appstate.BuildSettingPushName(*a.Name)); err != nil {
			return nil, err
		}
		c.mu.Lock()
		c.profileName = *a.Name
		c.mu.Unlock()
		c.emit("profile_update", empty)
		return empty, nil
	case "profile_set_about":
		if err := cli.SetStatusMessage(ctx, types.SetStatusInput{Text: a.About}); err != nil {
			return nil, err
		}
		c.emit("profile_update", empty)
		return empty, nil
	case "profile_qr", "profile_qr_revoke":
		link, err := cli.GetContactQRLink(ctx, cmd == "profile_qr_revoke")
		if err != nil {
			return nil, err
		}
		png, err := qrcode.Encode(link, qrcode.Medium, 256)
		if err != nil {
			return nil, err
		}
		return map[string]any{"png": "data:image/png;base64," + base64.StdEncoding.EncodeToString(png)}, nil
	case "communities_list":
		return c.communities(ctx, cli)
	case "status_seen":
		jid, _ := types.ParseJID(*a.JID)
		jid = c.syncer.Canonical(jid)
		item, _, err := c.chats.Status(jid.String(), *a.ID)
		if err != nil {
			return nil, err
		}
		batch := []*readBatch{{sender: jid, ids: []types.MessageID{item.ID}, latest: time.Unix(item.Timestamp, 0)}}
		if err = sendReadBatches(ctx, cli.MarkRead, batch, types.StatusBroadcastJID, a.ReadReceipts); err != nil {
			return nil, err
		}
		if err = c.chats.MarkStatusSeen(jid.String(), item.ID); err != nil {
			return nil, err
		}
		c.emit("status_update", empty)
		return empty, nil
	case "status_reply":
		return c.replyStatus(ctx, cli, a)
	case "status_post_text":
		return c.postStatus(ctx, cli, own, a)
	case "status_post_photo":
		photoCtx, cancelPhoto := context.WithTimeout(parent, 2*time.Minute)
		defer cancelPhoto()
		net := &mediaNet{own: own, upload: cli.Upload, send: cli.SendMessage}
		return c.postStatusPhoto(photoCtx, a, net)
	case "status_privacy":
		return c.statusPrivacy(ctx, cli)
	case "status_delete":
		return c.deleteStatus(ctx, cli, *a.ID)
	case "call_reject":
		call, err := c.chats.GetCall(*a.CallID)
		if err != nil {
			return nil, err
		}
		raw := call.CallerJID
		if raw == "" {
			raw = call.ChatJID
		}
		jid, err := types.ParseJID(raw)
		if err != nil {
			return nil, err
		}
		if err = cli.RejectCall(ctx, jid, call.ID); err != nil {
			return nil, err
		}
		c.syncer.CallRejected(call.ID)
		return empty, nil
	}
	return nil, ErrUnsupported
}
func (c *Client) profile(ctx context.Context, cli *whatsmeow.Client, own types.JID) (any, error) {
	info, err := cli.GetUserInfo(ctx, []types.JID{own})
	if err != nil {
		return nil, err
	}
	about := info[own].Status
	c.mu.Lock()
	name := c.profileName
	c.mu.Unlock()
	if name == "" {
		var stored string
		if c.db.QueryRowContext(ctx, `SELECT push_name FROM whatsmeow_device LIMIT 1`).Scan(&stored) == nil {
			name = stored
		}
	}
	avatar, _ := c.Avatar(own.String())
	return map[string]any{"name": name, "about": about, "phone_formatted": store.FallbackName(own), "avatar": avatar}, nil
}
func (c *Client) communities(ctx context.Context, cli *whatsmeow.Client) ([]community, error) {
	groups, err := cli.GetJoinedGroups(ctx)
	if err != nil {
		return nil, err
	}
	return c.communityTree(ctx, cli, groups)
}
func (c *Client) communityTree(ctx context.Context, cli *whatsmeow.Client, groups []*types.GroupInfo) ([]community, error) {
	byID := map[types.JID]*types.GroupInfo{}
	for _, g := range groups {
		byID[g.JID] = g
	}
	out := []community{}
	for _, parent := range groups {
		if !parent.IsParent {
			continue
		}
		children, err := cli.GetSubGroups(ctx, parent.JID)
		if err != nil {
			return nil, err
		}
		picture, _ := cli.GetProfilePictureInfo(ctx, parent.JID, &whatsmeow.GetProfilePictureParams{IsCommunity: true, Preview: true})
		item := buildCommunity(parent, children, byID, func(id string) *store.Last {
			if local, err := c.chats.Get(id); err == nil {
				return local.Last
			}
			return nil
		})
		item.AvatarAvailable = picture != nil
		out = append(out, item)
	}
	return out, nil
}
func buildCommunity(parent *types.GroupInfo, children []*types.GroupLinkTarget, byID map[types.JID]*types.GroupInfo, last func(string) *store.Last) community {
	count := parent.ParticipantCount
	if count == 0 {
		count = len(parent.Participants)
	}
	item := community{JID: parent.JID.String(), Name: parent.Name, MemberCount: count, Groups: []communityGroup{}}
	for _, child := range children {
		row := communityGroup{JID: child.JID.String(), Name: child.Name, IsAnnouncement: child.IsDefaultSubGroup}
		if g := byID[child.JID]; g != nil {
			row.IsAnnouncement = row.IsAnnouncement || g.IsAnnounce
		}
		row.Last = last(row.JID)
		item.Groups = append(item.Groups, row)
	}
	return item
}
func (c *Client) replyStatus(ctx context.Context, cli *whatsmeow.Client, a protocol.F5Args) (any, error) {
	jid, _ := types.ParseJID(*a.JID)
	jid = c.syncer.Canonical(jid)
	item, _, err := c.chats.Status(jid.String(), *a.ID)
	if err != nil {
		return nil, err
	}
	return c.withTextFlight(ctx, *a.ClientID, func() (any, error) {
		return c.replyStatusOnce(ctx, jid, cli.Store.GetJID().ToNonAD(), c.syncer.FallbackName(jid), item, a, cli.SendMessage)
	})
}

// replyStatusOnce guarda la respuesta como pending antes de enviarla, para que
// la fila aparezca al momento y no se pierda un recibo temprano. Si falla queda
// failed y puede reintentarse con el mismo client_id.
func (c *Client) replyStatusOnce(ctx context.Context, jid, own types.JID, author string, item store.StatusItem, a protocol.F5Args, send func(context.Context, types.JID, *waE2E.Message, ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error)) (any, error) {
	old, findErr := c.chats.FindClient(*a.ClientID)
	if findErr == nil && (old.Status == nil || *old.Status != "failed") {
		return map[string]any{"message": old}, nil
	}
	if findErr != nil && !errors.Is(findErr, sql.ErrNoRows) {
		return nil, findErr
	}
	m, body, claimed, err := c.reserveStatusReply(jid, own, author, item, a, old, findErr == nil)
	if err != nil {
		return nil, err
	}
	if !claimed {
		return map[string]any{"message": m}, nil
	}
	c.emit("message_upsert", map[string]any{"message": m})
	c.chats.AdoptLast(m, c.emitRow)
	_, sendErr := send(ctx, jid, body, whatsmeow.SendRequestExtra{ID: m.ID, Timeout: 20 * time.Second})
	result := "sent"
	if sendErr != nil {
		result = "failed"
	}
	m, err = c.chats.UpdateMessageStatus(jid.String(), m.ID, result)
	if err != nil {
		return nil, err
	}
	c.emit("message_upsert", map[string]any{"message": m})
	c.chats.SyncLast(jid.String(), m.ID, "", c.emitRow)
	if sendErr != nil {
		return nil, sendErr
	}
	return map[string]any{"message": m}, nil
}

func (c *Client) reserveStatusReply(jid, own types.JID, author string, item store.StatusItem, a protocol.F5Args, old store.Message, retry bool) (store.Message, *waE2E.Message, bool, error) {
	text := ""
	if item.Text != nil {
		text = *item.Text
	}
	quoted := &waE2E.ContextInfo{StanzaID: &item.ID, Participant: proto.String(jid.String()), RemoteJID: proto.String(types.StatusBroadcastJID.String()), QuotedMessage: &waE2E.Message{Conversation: &text}}
	body := &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: a.Text, ContextInfo: quoted}}
	id := mediaMessageID(*a.ClientID)
	if retry {
		if old.ChatJID != jid.String() || old.ID != id {
			return old, nil, false, errors.New("client id does not match message")
		}
		if len(old.RetryPayload) > 0 {
			if err := proto.Unmarshal(old.RetryPayload, body); err != nil {
				return old, nil, false, err
			}
		}
		m, claimed, err := c.chats.BeginTextRetry(jid.String(), id)
		return m, body, claimed, err
	}
	payload, err := proto.Marshal(body)
	if err != nil {
		return old, nil, false, err
	}
	pending := "pending"
	m := store.Message{ID: id, ChatJID: jid.String(), SenderJID: own.String(), SenderName: "Tú", FromMe: true, Timestamp: time.Now().Unix(), Kind: "text", Text: a.Text, Status: &pending, ClientID: *a.ClientID, RetryPayload: payload, Reactions: []store.Reaction{}, Quoted: &store.Quoted{ID: item.ID, SenderName: author, Preview: short(text)}}
	return m, body, true, c.chats.PutMessage(m)
}
func short(s string) string {
	r := []rune(s)
	if len(r) > 120 {
		r = r[:120]
	}
	return string(r)
}
func (c *Client) postStatus(ctx context.Context, cli *whatsmeow.Client, own types.JID, a protocol.F5Args) (any, error) {
	id := strings.ToUpper(strings.ReplaceAll(*a.ClientID, "-", ""))
	if _, _, err := c.chats.Status(own.String(), id); err == nil {
		return map[string]any{}, nil
	}
	color, err := strconv.ParseUint((*a.Background)[1:], 16, 32)
	if err != nil {
		return nil, err
	}
	bg := uint32(color) | 0xff000000
	body := &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: a.Text, BackgroundArgb: &bg}}
	resp, err := cli.SendMessage(ctx, types.StatusBroadcastJID, body, whatsmeow.SendRequestExtra{ID: id, Timeout: 20 * time.Second})
	if err != nil {
		return nil, err
	}
	timestamp := resp.Timestamp
	if timestamp.IsZero() {
		timestamp = time.Now()
	}
	item := store.StatusItem{ID: id, Kind: "text", Text: a.Text, Background: a.Background, Timestamp: timestamp.Unix(), Viewed: true}
	if err = c.chats.PutStatus(own.String(), "Tú", item, nil, time.Now()); err != nil {
		return nil, err
	}
	c.emit("status_update", map[string]any{})
	return map[string]any{}, nil
}
func (c *Client) BeginF5(cmd string, a protocol.F5Args, done func(any, error)) {
	ctx, finish, ok := c.startOperation()
	if !ok {
		done(nil, errors.New("operation unavailable"))
		return
	}
	go func() { defer finish(); v, err := c.f5Operation(ctx, cmd, a); done(v, err) }()
}

var _ = fmt.Sprint
