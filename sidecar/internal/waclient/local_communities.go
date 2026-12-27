package waclient

import "whatsapp-app/sidecar/internal/store"

type localCommunity struct {
	JID             string           `json:"jid"`
	Name            string           `json:"name"`
	AvatarAvailable *bool            `json:"avatar_available"`
	Groups          []communityGroup `json:"groups"`
	MemberCount     *int             `json:"member_count"`
}

type localCommunityTree struct {
	Partial     bool             `json:"partial"`
	Communities []localCommunity `json:"communities"`
}

// localCommunities contains only locally known parents and joined children;
// membership counts and avatars remain unknown until a network response.
func (c *Client) localCommunities() (localCommunityTree, error) {
	out := localCommunityTree{Partial: true, Communities: []localCommunity{}}
	children := map[string][]communityGroup{}
	for _, archived := range []bool{false, true} {
		q := store.Query{Filter: "communities", Archived: archived, Limit: 500}
		for {
			page, err := c.chats.List(q)
			if err != nil {
				return out, err
			}
			for _, chat := range page.Chats {
				if chat.IsCommunity {
					out.Communities = append(out.Communities, localCommunity{JID: chat.JID, Name: chat.Name, Groups: []communityGroup{}})
				}
				if chat.CommunityJID != "" {
					children[chat.CommunityJID] = append(children[chat.CommunityJID], communityGroup{JID: chat.JID, Name: chat.Name, Last: chat.Last, IsAnnouncement: chat.IsAnnouncement})
				}
			}
			if page.NextCursor == nil {
				break
			}
			q.Cursor = page.NextCursor
		}
	}
	for i := range out.Communities {
		if groups := children[out.Communities[i].JID]; len(groups) > 0 {
			out.Communities[i].Groups = groups
		}
	}
	return out, nil
}
