package waclient

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/store"
)

// infoTimeout acota las consultas de red del panel de información.
const infoTimeout = 8 * time.Second

type chatInfo struct {
	Partial        bool    `json:"partial,omitempty"`
	JID            string  `json:"jid"`
	Name           string  `json:"name"`
	Kind           string  `json:"kind"`
	PhoneFormatted *string `json:"phone_formatted"`
	About          *string `json:"about"`
	MemberCount    *int    `json:"member_count"`
	MediaCount     int     `json:"media_count"`
	StarredCount   int     `json:"starred_count"`
	// Group solo llega en grupos con conexión; CommonGroups, en chats de dos.
	Group        *groupDetails        `json:"group,omitempty"`
	CommonGroups []store.CommonGroup  `json:"common_groups,omitempty"`
	Pinned       *store.PinnedMessage `json:"pinned,omitempty"`
}

// chatInfo combina datos locales con about y miembros, que quedan en nil sin conexión.
func (c *Client) chatInfo(parent context.Context, raw string, localOnly bool) (chatInfo, error) {
	jid, err := types.ParseJID(raw)
	if err != nil {
		return chatInfo{}, err
	}
	jid = c.syncer.Canonical(jid)
	info := chatInfo{JID: jid.String(), Kind: store.KindForJID(jid)}
	info.Partial = localOnly || info.Kind == "direct" || info.Kind == "group"
	chat, err := c.chats.Get(info.JID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return info, err
	}
	info.Name = store.CleanName(chat.Name)
	if info.MediaCount, info.StarredCount, err = c.chats.ChatCounts(info.JID); err != nil {
		return info, err
	}
	if info.Kind == "direct" {
		if phone := c.syncer.FallbackName(jid); strings.HasPrefix(phone, "+") {
			info.PhoneFormatted = &phone
		}
		pn, lid := c.people(parent, nil).ids(jid)
		if info.CommonGroups, err = c.chats.SenderGroups(senderIDs(jid, pn, lid)); err != nil {
			return info, err
		}
	}
	if info.Pinned, err = c.chats.Pinned(info.JID, time.Now()); err != nil {
		return info, err
	}
	cli := c.currentWA()
	ctx, cancel := context.WithTimeout(parent, infoTimeout)
	defer cancel()
	if info.Name == "" && cli != nil && info.Kind == "direct" {
		info.Name = store.CleanName(c.contactName(ctx, cli, jid))
	}
	if info.Name == "" {
		info.Name = c.syncer.FallbackName(jid)
	}
	if !localOnly && cli != nil && cli.IsConnected() {
		info.Partial = !c.remoteChatInfo(ctx, cli, jid, &info)
	}
	return info, nil
}

// communityRef nombra la comunidad del grupo con lo que ya está guardado.
func (c *Client) communityRef(parent types.JID) *store.CommonGroup {
	if parent.IsEmpty() {
		return nil
	}
	chat, err := c.chats.Get(parent.String())
	if err != nil || store.CleanName(chat.Name) == "" {
		return nil
	}
	return &store.CommonGroup{JID: chat.JID, Name: store.CleanName(chat.Name)}
}

func (c *Client) remoteChatInfo(ctx context.Context, cli *whatsmeow.Client, jid types.JID, info *chatInfo) bool {
	switch info.Kind {
	case "direct":
		users, err := cli.GetUserInfo(ctx, []types.JID{jid})
		if err != nil || len(users) == 0 {
			return false
		}
		for _, user := range users {
			if about := store.ClipRunes(user.Status, maxAboutRunes); about != "" {
				info.About = &about
			}
		}
	case "group":
		group, err := c.groups.info(ctx, jid, cli.GetGroupInfo)
		if err != nil || group == nil {
			return false
		}
		if count := max(group.ParticipantCount, len(group.Participants)); count > 0 {
			info.MemberCount = &count
		}
		info.Group = c.people(ctx, cli).details(group)
		info.Group.Community = c.communityRef(group.LinkedParentJID)
	}
	return true
}
