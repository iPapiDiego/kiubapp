package waclient

import (
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"testing"
	"time"
	"whatsapp-app/sidecar/internal/store"
)

func TestContactAndGroupRecovery(t *testing.T) {
	if got := preferredContactName([]types.ContactInfo{{PushName: "Público"}, {FullName: "Agenda"}}); got != "Agenda" {
		t.Fatal("agenda precedence")
	}
	if got := preferredContactName([]types.ContactInfo{{PushName: "Público"}}); got != "Público" {
		t.Fatal("push name")
	}
	c, err := Open(t.TempDir(), func(string, any) {})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	direct := types.NewJID("51912942303", types.DefaultUserServer)
	if _, err = c.chats.Update(direct.String(), func(chat *store.Chat) { chat.Name = "Contacto sin nombre" }); err != nil {
		t.Fatal(err)
	}
	c.reconcile(direct, "", types.LocalChatSettings{})
	chat, err := c.chats.Get(direct.String())
	if err != nil || chat.Name != "+51 912 942 303" {
		t.Fatal("phone fallback")
	}
	group := types.NewJID("123", types.GroupServer)
	c.reconcile(group, "Grupo prueba", types.LocalChatSettings{Found: true, Pinned: true})
	chat, err = c.chats.Get(group.String())
	if err != nil || chat.Name != "Grupo prueba" || !chat.Pinned {
		t.Fatal("group metadata")
	}
}

func TestContactRecoverySkipsContactOnlyUpsert(t *testing.T) {
	var emitted []string
	c, err := Open(t.TempDir(), func(name string, _ any) { emitted = append(emitted, name) })
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	direct := types.NewJID("51912942303", types.DefaultUserServer)
	c.reconcile(direct, "\u200b  ", types.LocalChatSettings{})
	if len(emitted) != 0 {
		t.Fatal("contact-only must not emit chat_upsert")
	}
	chat, err := c.chats.Get(direct.String())
	if err != nil || chat.Name != "+51 912 942 303" {
		t.Fatal("blank contact name must fall back to number")
	}
	if _, err = c.chats.Update(direct.String(), func(chat *store.Chat) {
		chat.Last = &store.Last{Timestamp: 1, ID: "m1"}
	}); err != nil {
		t.Fatal(err)
	}
	c.reconcile(direct, "", types.LocalChatSettings{})
	if len(emitted) == 0 || emitted[len(emitted)-1] != "chat_upsert" {
		t.Fatal("real chat must emit chat_upsert")
	}
	if got := preferredContactName([]types.ContactInfo{{FullName: " \u200b ", PushName: "Push"}}); got != "Push" {
		t.Fatal("invisible full name must fall to push name")
	}
}

func TestOnDemandHistoryUsesAnchor(t *testing.T) {
	jid := types.NewJID("123", types.DefaultUserServer)
	info := &types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, IsFromMe: true}, ID: "anchor", Timestamp: time.Unix(12345, 0)}
	cli := &whatsmeow.Client{}
	msg := cli.BuildHistorySyncRequest(info, 50)
	req := msg.GetProtocolMessage().GetPeerDataOperationRequestMessage().GetHistorySyncOnDemandRequest()
	if req == nil || req.GetChatJID() != jid.String() || req.GetOldestMsgID() != "anchor" || req.GetOnDemandMsgCount() != 50 || req.GetOldestMsgTimestampMS() != 12345 {
		t.Fatal("invalid history anchor request")
	}
}
