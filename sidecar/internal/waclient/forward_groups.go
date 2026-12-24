package waclient

import (
	"context"
	"errors"

	"go.mau.fi/whatsmeow/types"
)

// groupWritable: ni la comunidad en sí ni un grupo «solo administradores» sin serlo.
func groupWritable(p people, info *types.GroupInfo) bool {
	if info == nil || info.IsParent {
		return false
	}
	if !info.IsAnnounce {
		return true
	}
	for _, item := range info.Participants {
		pn, lid := p.ids(item.PhoneNumber, item.LID, item.JID)
		if (item.IsAdmin || item.IsSuperAdmin) && p.isOwn(pn, lid) {
			return true
		}
	}
	return false
}

func blockedGroups(p people, groups []*types.GroupInfo) []string {
	out := []string{}
	for _, group := range groups {
		if !groupWritable(p, group) {
			out = append(out, group.JID.String())
		}
	}
	return out
}

// forwardBlocked lista los grupos que el selector de reenvío no debe ofrecer.
func (c *Client) forwardBlocked(ctx context.Context) (any, error) {
	cli := c.currentWA()
	if cli == nil || !cli.IsConnected() {
		return nil, errors.New("unavailable")
	}
	groups, err := c.groups.joined(ctx, cli.GetJoinedGroups)
	if err != nil {
		return nil, err
	}
	return map[string]any{"jids": blockedGroups(c.people(ctx, cli), groups)}, nil
}
