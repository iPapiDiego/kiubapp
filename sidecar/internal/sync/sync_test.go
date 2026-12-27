package sync

import (
	"go.mau.fi/whatsmeow/proto/waCommon"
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
	if !c.Pinned || !c.Archived || !c.Muted || len(names) != 5 {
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

func TestLIDNameResolution(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	lid := types.NewJID("123", types.HiddenUserServer)
	pn := types.NewJID("51912942303", types.DefaultUserServer)
	en := Engine{Store: s, Emit: func(string, any) {}, ResolvePN: func(j types.JID) types.JID {
		if j == lid {
			return pn
		}
		return types.JID{}
	}}
	en.Handle(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: lid}, ID: "x", Timestamp: time.Unix(1, 0)}, Message: &waE2E.Message{Conversation: proto.String("hola")}})
	c, err := s.Get(pn.String())
	if err != nil || c.Name != "+51 912 942 303" || c.JID != pn.String() {
		t.Fatal("LID resolution failed")
	}
	en.ResolvePN = func(types.JID) types.JID { return types.JID{} }
	if en.FallbackName(lid) != "Contacto sin nombre" {
		t.Fatal("unresolved LID fallback")
	}
}

func TestMessageMapping(t *testing.T) {
	e := Engine{}
	jid := types.NewJID("123", types.DefaultUserServer)
	info := types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, Sender: jid}, ID: "1", Timestamp: time.Unix(42, 0)}
	cases := []struct {
		data *waE2E.Message
		kind string
	}{{&waE2E.Message{Conversation: proto.String("texto")}, "text"}, {&waE2E.Message{ImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg")}}, "image"}, {&waE2E.Message{AudioMessage: &waE2E.AudioMessage{PTT: proto.Bool(true)}}, "voice"}, {&waE2E.Message{DocumentMessage: &waE2E.DocumentMessage{}}, "document"}, {&waE2E.Message{LocationMessage: &waE2E.LocationMessage{}}, "location"}}
	for _, tc := range cases {
		m := e.mapMessage(info, tc.data)
		if m.Kind != tc.kind {
			t.Fatal("wrong message kind")
		}
		if (tc.kind == "image" || tc.kind == "voice" || tc.kind == "document") && m.Media == nil {
			t.Fatal("missing media")
		}
	}
	ctx := &waE2E.ContextInfo{StanzaID: proto.String("m"), Participant: proto.String(jid.String()), QuotedMessage: &waE2E.Message{Conversation: proto.String(strings.Repeat("a", 130))}}
	m := e.mapMessage(info, &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("reply"), ContextInfo: ctx}})
	if m.Quoted == nil || len([]rune(m.Quoted.Preview)) != 120 {
		t.Fatal("quote")
	}
}

func TestReactionAndDeletionEvents(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	var eventsSeen []string
	e := Engine{Store: s, Emit: func(name string, _ any) { eventsSeen = append(eventsSeen, name) }}
	jid := types.NewJID("123", types.DefaultUserServer)
	info := types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, Sender: jid}, ID: "a", Timestamp: time.Unix(1, 0)}
	e.persistMessage(info, &waE2E.Message{Conversation: proto.String("hola")})
	e.persistMessage(info, &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: &waCommon.MessageKey{ID: proto.String("a")}, Text: proto.String("👍")}})
	m, err := s.GetMessage(jid.String(), "a")
	if err != nil || len(m.Reactions) != 1 || m.Reactions[0].Count != 1 {
		t.Fatal("reaction")
	}
	e.persistMessage(info, &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_REVOKE.Enum(), Key: &waCommon.MessageKey{ID: proto.String("a")}}})
	m, err = s.GetMessage(jid.String(), "a")
	if err != nil || m.Kind != "deleted" || m.Text != nil || eventsSeen[len(eventsSeen)-1] != "message_deleted" {
		t.Fatal("deletion")
	}
}

func TestCanonicalLIDEmitsRemoval(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	lid := types.NewJID("123", types.HiddenUserServer)
	pn := types.NewJID("123", types.DefaultUserServer)
	if _, err = s.Update(lid.String(), func(*store.Chat) {}); err != nil {
		t.Fatal(err)
	}
	var event string
	e := Engine{Store: s, Emit: func(name string, _ any) {
		if name == "chat_remove" {
			event = name
		}
	}, ResolvePN: func(types.JID) types.JID { return pn }}
	if e.Canonical(lid) != pn || event != "chat_remove" {
		t.Fatal("merge notification missing")
	}
}

func TestCanonicalLIDEmitsMergedInto(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	lid := types.NewJID("123", types.HiddenUserServer)
	pn := types.NewJID("51912942303", types.DefaultUserServer)
	if _, err = s.Update(lid.String(), func(*store.Chat) {}); err != nil {
		t.Fatal(err)
	}
	var removed map[string]any
	e := Engine{Store: s, Emit: func(name string, data any) {
		if name == "chat_remove" {
			removed, _ = data.(map[string]any)
		}
	}, ResolvePN: func(types.JID) types.JID { return pn }}
	if e.Canonical(lid) != pn || removed == nil {
		t.Fatal("merge notification missing")
	}
	if removed["jid"] != lid.String() || removed["merged_into"] != pn.String() {
		t.Fatalf("unexpected merge payload: %+v", removed)
	}
}

func TestCallsMapping(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	var incoming bool
	e := Engine{Store: s, Emit: func(name string, _ any) {
		if name == "call_incoming" {
			incoming = true
		}
	}}
	jid := types.NewJID("123", types.DefaultUserServer)
	e.callOffer(types.BasicCallMeta{From: jid, CallID: "a", Timestamp: time.Unix(42, 0)}, true)
	c, err := s.GetCall("a")
	if err != nil || !incoming || c.Kind != "video" || c.Direction != "missed" || c.CallerJID != jid.String() {
		t.Fatal("offer mapping")
	}
	r := &waSyncAction.CallLogRecord{CallID: proto.String("b"), CallCreatorJID: proto.String(jid.String()), IsIncoming: proto.Bool(true), IsVideo: proto.Bool(false), CallResult: waSyncAction.CallLogRecord_MISSED.Enum(), StartTime: proto.Int64(50)}
	e.appCall(&events.AppState{SyncActionValue: &waSyncAction.SyncActionValue{CallLogAction: &waSyncAction.CallLogAction{CallLogRecord: r}}})
	c, err = s.GetCall("b")
	if err != nil || c.Direction != "missed" || c.Kind != "voice" {
		t.Fatal("call log mapping")
	}
}
