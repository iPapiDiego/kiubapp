package sync

import (
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"strings"
	"testing"
	"time"
	"whatsapp-app/sidecar/internal/store"
)

func TestEvents(t *testing.T) {
	s, e := store.Open(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	defer s.Close()
	var names []string
	en := Engine{Store: s, Emit: func(name string, _ any) { names = append(names, name) }}
	jid := types.NewJID("12345678", types.DefaultUserServer)
	en.Handle(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: jid}, ID: "x", Timestamp: time.Unix(123, 0)}, Message: &waE2E.Message{Conversation: proto.String(strings.Repeat("á", 130))}})
	c, e := s.Get(jid.String())
	if e != nil || c.Unread != 1 || len([]rune(c.Last.Preview)) != 120 {
		t.Fatal("message mapping")
	}
	en.Handle(&events.Pin{JID: jid, Action: &waSyncAction.PinAction{Pinned: proto.Bool(true)}})
	en.Handle(&events.Archive{JID: jid, Action: &waSyncAction.ArchiveChatAction{Archived: proto.Bool(true)}})
	en.Handle(&events.Mute{JID: jid, Action: &waSyncAction.MuteAction{Muted: proto.Bool(true)}})
	c, _ = s.Get(jid.String())
	if !c.Pinned || !c.Archived || !c.Muted || len(names) != 4 {
		t.Fatal("app state mapping")
	}
	en.Handle(&events.DeleteChat{JID: jid})
	if names[len(names)-1] != "chat_remove" {
		t.Fatal("remove")
	}
}

func TestFavoritesAppState(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	en := Engine{Store: s, Emit: func(string, any) {}}
	jid := types.NewJID("12345678", types.DefaultUserServer)
	en.Handle(&events.AppState{Index: []string{"favorites"}, SyncActionValue: &waSyncAction.SyncActionValue{FavoritesAction: &waSyncAction.FavoritesAction{Favorites: []*waSyncAction.FavoritesAction_Favorite{{ID: proto.String(jid.String())}}}}})
	c, err := s.Get(jid.String())
	if err != nil || !c.Favorite {
		t.Fatal("favorite missing")
	}
	en.Handle(&events.AppState{Index: []string{"favorites"}, SyncActionValue: &waSyncAction.SyncActionValue{FavoritesAction: &waSyncAction.FavoritesAction{}}})
	c, err = s.Get(jid.String())
	if err != nil || c.Favorite {
		t.Fatal("favorite not removed")
	}
}
