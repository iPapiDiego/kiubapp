package sync

import (
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"testing"
)

func TestGroupAdminRevokeWaitsForVerificationAndEditsStayAuthorOnly(t *testing.T) {
	group := types.NewJID("123", types.GroupServer)
	author := types.NewJID("1", types.DefaultUserServer)
	admin := types.NewJID("2", types.DefaultUserServer)
	h := newAuthHarness(t, author, types.NewJID("3", types.HiddenUserServer))
	h.live(group, author, true, "m1", "original", 100)
	var confirm func(bool)
	h.e.VerifyGroupAdmin = func(_ types.MessageInfo, done func(bool)) { confirm = done }
	h.control(group, admin, true, false, "edit", waE2E.ProtocolMessage_MESSAGE_EDIT, "m1", "bad")
	if confirm != nil {
		t.Fatal("edit requested admin verification")
	}
	h.control(group, admin, true, false, "delete", waE2E.ProtocolMessage_REVOKE, "m1", "")
	if confirm == nil {
		t.Fatal("admin verification not requested")
	}
	m, err := h.s.GetMessage(group.String(), "m1")
	if err != nil || m.Kind == "deleted" {
		t.Fatal("deleted before verification")
	}
	confirm(false)
	m, _ = h.s.GetMessage(group.String(), "m1")
	if m.Kind == "deleted" {
		t.Fatal("deleted without authorization")
	}
	h.control(group, admin, true, false, "delete2", waE2E.ProtocolMessage_REVOKE, "m1", "")
	confirm(true)
	m, _ = h.s.GetMessage(group.String(), "m1")
	if m.Kind != "deleted" {
		t.Fatal("admin deletion was not applied")
	}
}
