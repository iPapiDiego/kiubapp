package waclient

import (
	"context"
	"testing"
	"whatsapp-app/sidecar/internal/store"
)

func TestLocalInfoReportsPendingRemoteFields(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	jid := "12345678@s.whatsapp.net"
	if _, err := c.chats.Update(jid, func(chat *store.Chat) { chat.Name = "Ejemplo"; chat.Kind = "direct" }); err != nil {
		t.Fatal(err)
	}
	info, err := c.chatInfo(context.Background(), jid, true)
	if err != nil || !info.Partial || info.Name != "Ejemplo" || info.About != nil || info.MemberCount != nil || info.Group != nil {
		t.Fatalf("local chat info: %+v %v", info, err)
	}
	person, err := c.personInfo(context.Background(), jid, true)
	if err != nil || !person.Partial || person.About != nil {
		t.Fatalf("local person info: %+v %v", person, err)
	}
	full, err := c.chatInfo(context.Background(), jid, false)
	if err != nil || !full.Partial {
		t.Fatalf("offline chat info must remain partial: %+v %v", full, err)
	}
	fullPerson, err := c.personInfo(context.Background(), jid, false)
	if err != nil || !fullPerson.Partial {
		t.Fatalf("offline person info must remain partial: %+v %v", fullPerson, err)
	}
}
