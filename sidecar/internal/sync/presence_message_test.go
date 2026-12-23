package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

type typingEvent struct {
	name   string
	jid    any
	typing any
}

func typingEngine(t *testing.T) (*Engine, *[]typingEvent) {
	e, _, _ := callEngine(t)
	seen := &[]typingEvent{}
	e.presenceTTL = 60 * time.Millisecond
	e.Emit = func(name string, data any) {
		m, _ := data.(map[string]any)
		*seen = append(*seen, typingEvent{name, m["jid"], m["typing"]})
	}
	t.Cleanup(e.ClearPresence)
	return e, seen
}

func composing(e *Engine, chat types.JID) {
	e.Handle(&events.ChatPresence{MessageSource: types.MessageSource{Chat: chat}, State: types.ChatPresenceComposing})
}

func incoming(e *Engine, chat types.JID, id string, fromMe bool) {
	e.Handle(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: chat, IsFromMe: fromMe, IsGroup: chat.Server == types.GroupServer}, ID: id, Timestamp: time.Now()}, Message: &waE2E.Message{Conversation: proto.String("hola")}})
}

func typingOf(e *Engine, jid types.JID) bool {
	e.presenceMu.Lock()
	defer e.presenceMu.Unlock()
	p := e.presence[jid.String()]
	return p != nil && p.typing
}

func TestLiveMessageEndsTypingBeforeItIsEmitted(t *testing.T) {
	e, seen := typingEngine(t)
	composing(e, callPeer)
	*seen = nil
	incoming(e, callPeer, "m1", false)
	if len(*seen) == 0 || (*seen)[0].name != "presence" || (*seen)[0].typing != false {
		t.Fatal(*seen)
	}
	e.Handle(&events.Presence{From: callPeer})
	// Pasado el plazo cancelado no llega otra publicación.
	count := len(*seen)
	time.Sleep(150 * time.Millisecond)
	for _, ev := range (*seen)[1:] {
		if ev.name == "presence" && ev.typing != false {
			t.Fatal("typing came back", *seen)
		}
	}
	if len(*seen) != count {
		t.Fatal("cancelled timer fired", *seen)
	}
	composing(e, callPeer)
	if !typingOf(e, callPeer) {
		t.Fatal("new typing not shown")
	}
}

func TestOwnHistoryReactionAndGroupKeepTyping(t *testing.T) {
	e, _ := typingEngine(t)
	e.presenceTTL = time.Hour
	composing(e, callPeer)
	incoming(e, callPeer, "own", true)
	e.persistMessage(types.MessageInfo{MessageSource: types.MessageSource{Chat: callPeer, Sender: callPeer}, ID: "old", Timestamp: time.Unix(10, 0)}, &waE2E.Message{Conversation: proto.String("antiguo")})
	e.Handle(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: callPeer, Sender: callPeer}, ID: "r", Timestamp: time.Now()}, Message: &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Text: proto.String("👍")}}})
	if !typingOf(e, callPeer) {
		t.Fatal("typing removed")
	}
	group := types.NewJID("123", types.GroupServer)
	composing(e, group)
	incoming(e, group, "g", false)
	if !typingOf(e, group) {
		t.Fatal("group typing removed")
	}
}
