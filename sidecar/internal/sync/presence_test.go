package sync

import (
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"testing"
	"time"
)

func TestPresenceMergeAndExpiry(t *testing.T) {
	emitted := make(chan map[string]any, 10)
	e := Engine{presenceTTL: 80 * time.Millisecond, Emit: func(_ string, v any) { emitted <- v.(map[string]any) }}
	defer e.ClearPresence()
	jid := types.NewJID("123", types.DefaultUserServer)
	next := func() map[string]any {
		select {
		case v := <-emitted:
			return v
		case <-time.After(time.Second):
			t.Fatal("missing presence")
			return nil
		}
	}
	e.Handle(&events.Presence{From: jid})
	p := next()
	if p["typing"] != false || p["online"].(*bool) == nil || !*p["online"].(*bool) {
		t.Fatal("online state")
	}
	e.Handle(&events.ChatPresence{MessageSource: types.MessageSource{Chat: jid}, State: types.ChatPresenceComposing})
	p = next()
	if p["typing"] != true || !*p["online"].(*bool) {
		t.Fatal("typing lost online")
	}
	e.Handle(&events.Presence{From: jid, Unavailable: true})
	p = next()
	if p["typing"] != true || *p["online"].(*bool) {
		t.Fatal("online lost typing")
	}
	p = next()
	if p["typing"] != false || *p["online"].(*bool) {
		t.Fatal("expiration lost online")
	}
}
func TestPresenceRefreshCancelsOldTimer(t *testing.T) {
	e := Engine{presenceTTL: time.Hour, Emit: func(string, any) {}}
	defer e.ClearPresence()
	v := true
	e.setPresence("1", &v, nil)
	old := e.presence["1"]
	generation := old.generation
	e.setPresence("1", &v, nil)
	e.expireTyping("1", old, generation)
	if !old.typing {
		t.Fatal("stale timer expired refreshed state")
	}
	e.ClearPresence()
	e.setPresence("1", &v, nil)
	e.expireTyping("1", old, old.generation)
	if !e.presence["1"].typing {
		t.Fatal("stale session expired new state")
	}
}
