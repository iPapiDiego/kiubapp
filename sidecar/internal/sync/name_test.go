package sync

import (
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func TestStoredSymbolSenderNamesAreRefreshed(t *testing.T) {
	ana := types.NewJID("51911111111", types.DefaultUserServer)
	agenda := types.NewJID("51922222222", types.DefaultUserServer)
	lid := types.NewJID("99999999999999", types.HiddenUserServer)
	e := &Engine{Name: func(jid types.JID) string {
		if jid == agenda {
			return "~"
		}
		return ""
	}}
	page := []store.Message{
		{ChatJID: "1@g.us", SenderJID: ana.String(), SenderName: "."},
		{ChatJID: "1@g.us", SenderJID: agenda.String(), SenderName: "~"},
		{ChatJID: "1@g.us", SenderJID: lid.String(), SenderName: "-"},
		{ChatJID: "1@g.us", SenderJID: agenda.String(), SenderName: "Eva", Quoted: &store.Quoted{SenderJID: ana.String(), SenderName: "."}},
	}
	e.RefreshSenderNames(page)
	for i, want := range []string{"+51 911 111 111", "~", "Contacto sin nombre", "Eva"} {
		if page[i].SenderName != want {
			t.Errorf("sender %d = %q, want %q", i, page[i].SenderName, want)
		}
	}
	if got := page[3].Quoted.SenderName; got != "+51 911 111 111" {
		t.Errorf("quoted = %q", got)
	}
}

func TestSymbolPushNameIsIgnored(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	e := &Engine{Store: s, Emit: func(string, any) {}}
	jid := types.NewJID("51933333333", types.DefaultUserServer)
	info := types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, Sender: jid}, ID: "m1", PushName: "."}
	msg := &events.Message{Info: info, Message: &waE2E.Message{Conversation: proto.String("hola")}}
	e.Handle(msg)
	e.Handle(&events.PushName{JID: jid, NewPushName: "~"})
	chat, err := s.Get(jid.String())
	if err != nil || chat.Name != "+51 933 333 333" {
		t.Fatalf("chat name = %q, %v", chat.Name, err)
	}
	stored, err := s.GetMessage(jid.String(), "m1")
	if err != nil || stored.SenderName != "+51 933 333 333" {
		t.Fatalf("sender name = %q, %v", stored.SenderName, err)
	}
}
