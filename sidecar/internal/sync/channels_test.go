package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func TestNewsletterJoinStoresRealChannelName(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	e := Engine{Store: s, Emit: func(string, any) {}}
	channel := types.NewJID("123456", types.NewsletterServer)
	e.Handle(&events.NewsletterJoin{NewsletterMetadata: types.NewsletterMetadata{
		ID:         channel,
		ThreadMeta: types.NewsletterThreadMetadata{Name: types.NewsletterText{Text: "  Novedades  "}},
	}})
	chat, err := s.Get(channel.String())
	if err != nil || chat.Name != "Novedades" || chat.Kind != "channel" {
		t.Fatalf("channel after join = %+v, %v", chat, err)
	}
}

func TestNewsletterMessageUsesChannelFallback(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	var seen []string
	e := Engine{Store: s, Emit: func(name string, _ any) { seen = append(seen, name) }}
	channel := types.NewJID("123456", types.NewsletterServer)
	e.Handle(&events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: channel, Sender: channel},
			ID:            "c1", Timestamp: time.Unix(100, 0), PushName: "No usar",
		},
		Message: &waE2E.Message{Conversation: proto.String("nuevo post")},
	})
	chat, err := s.Get(channel.String())
	if err != nil || chat.Name != "Canal sin nombre" || chat.Kind != "channel" || chat.Last == nil || chat.Last.Preview != "nuevo post" {
		t.Fatalf("channel message chat = %+v, %v", chat, err)
	}
	msg, err := s.GetMessage(channel.String(), "c1")
	if err != nil || msg.SenderName != "Canal sin nombre" {
		t.Fatalf("channel sender name = %q, %v", msg.SenderName, err)
	}
	if len(seen) == 0 {
		t.Fatal("expected channel events")
	}
}

func TestBroadcastListIncomingUsesSenderChat(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	e := Engine{Store: s, Emit: func(string, any) {}}
	list := types.NewJID("999", types.BroadcastServer)
	sender := types.NewJID("51912942303", types.DefaultUserServer)
	e.Handle(&events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: list, Sender: sender, IsGroup: true},
			ID:            "b1", Timestamp: time.Unix(100, 0),
		},
		Message: &waE2E.Message{Conversation: proto.String("difusion")},
	})
	if _, err = s.Get(list.String()); err == nil {
		t.Fatal("incoming broadcast list must not create a contact chat under @broadcast")
	}
	chat, err := s.Get(sender.String())
	if err != nil || chat.Last == nil || chat.Last.Preview != "difusion" || chat.Name != "+51 912 942 303" {
		t.Fatalf("broadcast sender chat = %+v, %v", chat, err)
	}
}

func TestOutgoingBroadcastListHasOwnFallback(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	e := Engine{Store: s, Emit: func(string, any) {}}
	list := types.NewJID("999", types.BroadcastServer)
	own := types.NewJID("51912942399", types.DefaultUserServer)
	e.Handle(&events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: list, Sender: own, IsFromMe: true, IsGroup: true},
			ID:            "b2", Timestamp: time.Unix(100, 0),
		},
		Message: &waE2E.Message{Conversation: proto.String("aviso")},
	})
	chat, err := s.Get(list.String())
	if err != nil || chat.Name != "Difusión sin nombre" || chat.Kind != "broadcast" {
		t.Fatalf("outgoing broadcast chat = %+v, %v", chat, err)
	}
}
