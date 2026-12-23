package sync

import (
	"testing"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/store"
)

func TestGroupLinkUpdatesCommunityMembership(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	e := Engine{Store: s, Emit: func(string, any) {}}
	parent := types.NewJID("100", types.GroupServer)
	child := types.NewJID("101", types.GroupServer)
	e.Handle(&events.GroupInfo{
		JID: parent,
		Link: &types.GroupLinkChange{
			Type:  types.GroupLinkChangeTypeSub,
			Group: types.GroupLinkTarget{JID: child, GroupName: types.GroupName{Name: "Avisos"}, GroupIsDefaultSub: types.GroupIsDefaultSub{IsDefaultSubGroup: true}},
		},
	})
	p, err := s.Get(parent.String())
	if err != nil || !p.IsCommunity || p.CommunityJID != "" {
		t.Fatalf("comunidad padre = %+v, %v", p, err)
	}
	g, err := s.Get(child.String())
	if err != nil || g.Kind != "group" || g.Name != "Avisos" || g.CommunityJID != parent.String() || !g.IsAnnouncement || g.IsCommunity {
		t.Fatalf("grupo enlazado = %+v, %v", g, err)
	}

	e.Handle(&events.GroupInfo{
		JID: parent,
		Unlink: &types.GroupLinkChange{
			Type:  types.GroupLinkChangeTypeSub,
			Group: types.GroupLinkTarget{JID: child},
		},
	})
	g, err = s.Get(child.String())
	if err != nil || g.CommunityJID != "" || g.IsAnnouncement || g.Kind != "group" {
		t.Fatalf("grupo tras desvincular = %+v, %v", g, err)
	}
}

func TestLeavingCommunityReturnsGroupsToNormal(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	own := types.NewJID("999", types.DefaultUserServer)
	e := Engine{Store: s, Emit: func(string, any) {}, OwnJID: func() types.JID { return own }}
	parent := types.NewJID("100", types.GroupServer)
	child := types.NewJID("101", types.GroupServer)
	e.Handle(&events.GroupInfo{
		JID: parent,
		Link: &types.GroupLinkChange{
			Type:  types.GroupLinkChangeTypeSub,
			Group: types.GroupLinkTarget{JID: child, GroupName: types.GroupName{Name: "Calas"}, GroupIsDefaultSub: types.GroupIsDefaultSub{IsDefaultSubGroup: false}},
		},
	})
	if g, _ := s.Get(child.String()); g.CommunityJID != parent.String() || g.IsAnnouncement {
		t.Fatalf("enlace previo = %+v", g)
	}
	e.Handle(&events.GroupInfo{JID: parent, Leave: []types.JID{own}})
	p, err := s.Get(parent.String())
	if err != nil || p.IsCommunity {
		t.Fatalf("comunidad tras salir = %+v, %v", p, err)
	}
	g, err := s.Get(child.String())
	if err != nil || g.CommunityJID != "" || g.IsAnnouncement {
		t.Fatalf("grupo tras salir de comunidad = %+v, %v", g, err)
	}
}

func TestLeavingCommunityGroupReturnsItToNormal(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	own := types.NewJID("999", types.DefaultUserServer)
	e := Engine{Store: s, Emit: func(string, any) {}, OwnJID: func() types.JID { return own }}
	parent := types.NewJID("100", types.GroupServer)
	child := types.NewJID("101", types.GroupServer)
	e.Handle(&events.GroupInfo{
		JID: child,
		Link: &types.GroupLinkChange{
			Type:  types.GroupLinkChangeTypeParent,
			Group: types.GroupLinkTarget{JID: parent, GroupIsDefaultSub: types.GroupIsDefaultSub{IsDefaultSubGroup: true}},
		},
	})
	g, _ := s.Get(child.String())
	if g.CommunityJID != parent.String() || !g.IsAnnouncement {
		t.Fatalf("enlace padre = %+v", g)
	}
	e.Handle(&events.GroupInfo{JID: child, Leave: []types.JID{own}})
	g, _ = s.Get(child.String())
	if g.CommunityJID != "" || g.IsAnnouncement {
		t.Fatalf("grupo al salir = %+v", g)
	}
	if p, _ := s.Get(parent.String()); !p.IsCommunity {
		t.Fatalf("comunidad padre = %+v", p)
	}
}
