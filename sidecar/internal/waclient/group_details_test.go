package waclient

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types"
)

func testPeople() people {
	pnOf := map[string]string{"900001": "34611000001"}
	lidOf := map[string]string{"34611000001": "900001"}
	names := map[string]string{"34611000001@s.whatsapp.net": "Ana", "900002@lid": "Beto"}
	return people{
		pn: func(j types.JID) types.JID {
			if v := pnOf[j.User]; v != "" {
				return types.NewJID(v, types.DefaultUserServer)
			}
			return types.JID{}
		},
		lid: func(j types.JID) types.JID {
			if v := lidOf[j.User]; v != "" {
				return types.NewJID(v, types.HiddenUserServer)
			}
			return types.JID{}
		},
		name: func(j types.JID) string { return names[j.String()] },
		own:  types.NewJID("34699999999", types.DefaultUserServer),
	}
}

func TestGroupDetailsJoinsLIDAndPhone(t *testing.T) {
	info := &types.GroupInfo{OwnerJID: types.NewJID("900001", types.HiddenUserServer)}
	info.Topic = "  Descripción  "
	info.IsAnnounce = true
	info.GroupCreated = time.Unix(1_700_000_000, 0)
	info.Participants = []types.GroupParticipant{
		{JID: types.NewJID("900002", types.HiddenUserServer)},
		{JID: types.NewJID("900001", types.HiddenUserServer), IsAdmin: true},
		{JID: types.NewJID("34699999999", types.DefaultUserServer)},
	}
	got := testPeople().details(info)
	if got.Description != "Descripción" || !got.AdminsSend || got.CreatedAt != 1_700_000_000 {
		t.Fatalf("datos del grupo: %+v", got)
	}
	if got.CreatedBy == nil || got.CreatedBy.JID != "34611000001@s.whatsapp.net" || got.CreatedBy.Name != "Ana" {
		t.Fatalf("creador sin unir: %+v", got.CreatedBy)
	}
	if len(got.Members) != 3 || !got.Members[0].Me || got.Members[1].Role != "admin" {
		t.Fatalf("orden: %+v", got.Members)
	}
	if got.Members[1].Alias != "900001@lid" {
		t.Fatalf("alias: %+v", got.Members[1])
	}
	if lid := got.Members[2]; lid.Phone != "" || lid.Name != "Beto" {
		t.Fatalf("un LID nunca es un número: %+v", lid)
	}
}

func TestGroupMembersAreCapped(t *testing.T) {
	list := make([]types.GroupParticipant, maxGroupParticipants+10)
	for i := range list {
		list[i].JID = types.NewJID("3460000"+string(rune('0'+i%10)), types.DefaultUserServer)
	}
	if got := testPeople().members(list); len(got) != maxGroupParticipants {
		t.Fatalf("sin tope: %d", len(got))
	}
}

func TestMentionsResolveOnlyKnownPeople(t *testing.T) {
	got := testPeople().mentions([]string{"900001", "900002", "55555555"})
	if len(got) != 2 {
		t.Fatalf("menciones: %+v", got)
	}
	if got[0].Name != "Ana" || got[0].JID != "34611000001@s.whatsapp.net" {
		t.Fatalf("por LID: %+v", got[0])
	}
	if got[1].Name != "Beto" || got[1].Phone != "" || got[1].JID != "900002@lid" {
		t.Fatalf("LID sin número: %+v", got[1])
	}
}
