package waclient

import (
	"context"
	"encoding/json"
	"testing"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

func TestLocalCommunitiesOfflineAndUnknownCounts(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	rows := []store.Chat{
		{JID: "1@g.us", Name: "Comunidad", Kind: "group", IsCommunity: true},
		{JID: "2@g.us", Name: "Anuncios", Kind: "group", CommunityJID: "1@g.us", IsAnnouncement: true, Archived: true},
		{JID: "3@g.us", Name: "Grupo", Kind: "group", CommunityJID: "1@g.us"},
	}
	for _, chat := range rows {
		chat := chat
		if _, err := c.chats.Update(chat.JID, func(dst *store.Chat) { *dst = chat }); err != nil {
			t.Fatal(err)
		}
	}
	local := true
	result, err := c.f5Operation(context.Background(), "communities_list", protocol.F5Args{LocalOnly: &local})
	if err != nil {
		t.Fatal(err)
	}
	b, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	var decoded struct {
		Partial     bool `json:"partial"`
		Communities []struct {
			MemberCount     *int             `json:"member_count"`
			AvatarAvailable *bool            `json:"avatar_available"`
			Groups          []communityGroup `json:"groups"`
		} `json:"communities"`
	}
	if err = json.Unmarshal(b, &decoded); err != nil {
		t.Fatal(err)
	}
	if !decoded.Partial || len(decoded.Communities) != 1 || len(decoded.Communities[0].Groups) != 2 || decoded.Communities[0].MemberCount != nil || decoded.Communities[0].AvatarAvailable != nil {
		t.Fatalf("unexpected local tree: %s", b)
	}
}
