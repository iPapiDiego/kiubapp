package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

func unavailable(info types.MessageInfo, kind events.UnavailableType) *events.UndecryptableMessage {
	return &events.UndecryptableMessage{Info: info, IsUnavailable: true, UnavailableType: kind}
}

func incomingInfo(chat, sender types.JID, id string, at int64) types.MessageInfo {
	return types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: sender, IsGroup: chat.Server == types.GroupServer}, ID: id, Timestamp: time.Unix(at, 0)}
}

func countEvents(events []capturedEvent, name string) (n int) {
	for _, ev := range events {
		if ev.name == name {
			n++
		}
	}
	return n
}

func TestViewOnceUnavailableStoresMarkerOnce(t *testing.T) {
	s, en, seen := captureEngine(t, nil)
	jid := types.NewJID("123", types.DefaultUserServer)
	info := incomingInfo(jid, jid, "v1", 10)
	en.Handle(unavailable(info, events.UnavailableTypeViewOnce))
	en.Handle(unavailable(info, events.UnavailableTypeViewOnce))
	m, err := s.GetMessage(jid.String(), "v1")
	if err != nil || m.Kind != "unsupported" || !m.ViewOnce || m.Media != nil || m.Text != nil {
		t.Fatalf("marcador = %+v %v", m, err)
	}
	c, err := s.Get(jid.String())
	if err != nil || c.Unread != 1 || c.Last == nil || c.Last.Preview != "Visualización única" || c.Last.ID != "v1" || c.LocalActivity == 0 {
		t.Fatalf("chat = %+v %v", c, err)
	}
	got := lastMessageEvent(*seen)
	if countEvents(*seen, "message_upsert") != 1 || got.data["live"] != true || got.data["preview"] != "Visualización única" {
		t.Fatalf("aviso = %+v", got)
	}
}

func TestViewOnceMarkerInGroupUsesNumberAndOwnDoesNotCountUnread(t *testing.T) {
	s, en, _ := captureEngine(t, nil)
	lid := types.NewJID("999", types.HiddenUserServer)
	pn := types.NewJID("123", types.DefaultUserServer)
	en.ResolvePN = func(j types.JID) types.JID {
		if j == lid {
			return pn
		}
		return types.EmptyJID
	}
	group := types.NewJID("55", types.GroupServer)
	en.Handle(unavailable(incomingInfo(group, pn, "g1", 10), events.UnavailableTypeViewOnce))
	if c, err := s.Get(group.String()); err != nil || c.Unread != 1 || c.Last.Preview != "Visualización única" {
		t.Fatalf("grupo = %+v %v", c, err)
	}
	own := incomingInfo(lid, pn, "o1", 11)
	own.IsFromMe = true
	en.Handle(unavailable(own, events.UnavailableTypeViewOnce))
	m, err := s.GetMessage(pn.String(), "o1")
	if err != nil || !m.FromMe || m.Status == nil || *m.Status != "sent" {
		t.Fatalf("propio = %+v %v", m, err)
	}
	if c, err := s.Get(pn.String()); err != nil || c.Unread != 0 || c.Last.ID != "o1" {
		t.Fatalf("chat directo = %+v %v", c, err)
	}
}

func TestRealMessagePrevailsOverViewOnceMarker(t *testing.T) {
	s, en, seen := captureEngine(t, nil)
	jid := types.NewJID("123", types.DefaultUserServer)
	info := incomingInfo(jid, jid, "v1", 10)
	real := &events.Message{Info: info, Message: &waE2E.Message{Conversation: proto.String("hola")}}
	en.Handle(unavailable(info, events.UnavailableTypeViewOnce))
	en.Handle(real)
	m, _ := s.GetMessage(jid.String(), "v1")
	c, _ := s.Get(jid.String())
	if m.Kind != "text" || m.ViewOnce || c.Unread != 1 || c.Last.Preview != "hola" || c.Last.Kind != "text" {
		t.Fatalf("real = %+v chat = %+v last = %+v", m, c, c.Last)
	}
	if lastMessageEvent(*seen).data["live"] != false {
		t.Fatal("el reemplazo no debe volver a avisar")
	}
	en.Handle(unavailable(info, events.UnavailableTypeViewOnce))
	if m, _ = s.GetMessage(jid.String(), "v1"); m.Kind != "text" {
		t.Fatalf("el marcador pisó el mensaje real: %+v", m)
	}
}

func TestOtherUndecryptableMessagesStayIgnored(t *testing.T) {
	s, en, seen := captureEngine(t, nil)
	jid := types.NewJID("123", types.DefaultUserServer)
	en.Handle(unavailable(incomingInfo(jid, jid, "a", 1), events.UnavailableTypeSenderDrop))
	en.Handle(&events.UndecryptableMessage{Info: incomingInfo(jid, jid, "b", 1), DecryptFailMode: events.DecryptFailHide})
	en.Handle(unavailable(incomingInfo(types.StatusBroadcastJID, jid, "c", 1), events.UnavailableTypeViewOnce))
	if _, err := s.Get(jid.String()); err == nil || len(*seen) != 0 {
		t.Fatalf("no debía haber nada: %+v", *seen)
	}
}
