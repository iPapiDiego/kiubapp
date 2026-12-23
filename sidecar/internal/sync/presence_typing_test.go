package sync

import (
	"sync"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

var (
	typingGroup = types.NewJID("123", types.GroupServer)
	ana         = types.NewJID("34600000001", types.DefaultUserServer)
	anaLID      = types.NewJID("999", types.HiddenUserServer)
	luis        = types.NewJID("34600000002", types.DefaultUserServer)
	me          = types.NewJID("34600000009", types.DefaultUserServer)
)

type typingLog struct {
	mu   sync.Mutex
	last map[string]any
}

func (l *typingLog) names() (out []string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	by, _ := l.last["typing_by"].([]map[string]string)
	for _, item := range by {
		out = append(out, item["name"])
	}
	return out
}

func groupTypingEngine(t *testing.T) (*Engine, *typingLog) {
	e, _, _ := callEngine(t)
	log := &typingLog{}
	e.presenceTTL = time.Hour
	e.OwnJID = func() types.JID { return me }
	e.ResolvePN = func(j types.JID) types.JID {
		if j == anaLID {
			return ana
		}
		return types.JID{}
	}
	e.Name = func(j types.JID) string { return map[types.JID]string{ana: "Ana", luis: "Luis"}[j] }
	e.Emit = func(name string, data any) {
		if name != "presence" {
			return
		}
		log.mu.Lock()
		defer log.mu.Unlock()
		log.last, _ = data.(map[string]any)
	}
	t.Cleanup(e.ClearPresence)
	return e, log
}

func typingFrom(e *Engine, sender types.JID, state types.ChatPresence) {
	e.Handle(&events.ChatPresence{MessageSource: types.MessageSource{Chat: typingGroup, Sender: sender, IsGroup: true}, State: state})
}

func same(t *testing.T, got []string, want ...string) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("typing = %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("typing = %v, want %v", got, want)
		}
	}
}

func TestGroupTypingPerPerson(t *testing.T) {
	e, log := groupTypingEngine(t)
	typingFrom(e, anaLID, types.ChatPresenceComposing)
	typingFrom(e, ana, types.ChatPresenceComposing) // la misma persona por número
	typingFrom(e, luis, types.ChatPresenceComposing)
	typingFrom(e, me, types.ChatPresenceComposing)
	same(t, log.names(), "Ana", "Luis")
	e.Handle(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: typingGroup, Sender: anaLID, IsGroup: true}, ID: "a", Timestamp: time.Now()}, Message: &waE2E.Message{Conversation: proto.String("hola")}})
	same(t, log.names(), "Luis")
	typingFrom(e, luis, types.ChatPresencePaused)
	same(t, log.names())
	if log.last["typing"] != false {
		t.Fatal("still typing", log.last)
	}
}

func TestGroupTypingExpiresEachPerson(t *testing.T) {
	e, log := groupTypingEngine(t)
	e.presenceTTL = 30 * time.Millisecond
	typingFrom(e, ana, types.ChatPresenceComposing)
	e.presenceTTL = time.Hour
	typingFrom(e, luis, types.ChatPresenceComposing)
	time.Sleep(120 * time.Millisecond)
	same(t, log.names(), "Luis")
	e.ClearPresence()
	if e.presence != nil {
		t.Fatal("presence kept")
	}
}

func TestRefreshSenderNamesOnlyFixesWeakGroupNames(t *testing.T) {
	e, _ := groupTypingEngine(t)
	group := typingGroup.String()
	page := []store.Message{
		{ChatJID: group, SenderJID: anaLID.String(), SenderName: "Contacto sin nombre"},
		{ChatJID: group, SenderJID: luis.String(), SenderName: "+34 600 00 00 02"},
		{ChatJID: group, SenderJID: luis.String(), SenderName: "Apodo"},
		{ChatJID: ana.String(), SenderJID: ana.String(), SenderName: ""},
	}
	e.Name = func(j types.JID) string { return map[types.JID]string{anaLID: "Ana", luis: "Luis"}[j] }
	e.RefreshSenderNames(page)
	for i, want := range []string{"Ana", "Luis", "Apodo", ""} {
		if page[i].SenderName != want {
			t.Fatalf("row %d = %q, want %q", i, page[i].SenderName, want)
		}
	}
}
