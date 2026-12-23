package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

func TestPresenceLastSeenAndForget(t *testing.T) {
	var last map[string]any
	e := Engine{Emit: func(_ string, v any) { last = v.(map[string]any) }}
	defer e.ClearPresence()
	jid := types.NewJID("34600000001", types.DefaultUserServer)
	seen := time.Unix(1000, 0)
	e.Handle(&events.Presence{From: jid, Unavailable: true, LastSeen: seen})
	if v, _ := last["last_seen"].(*int64); v == nil || *v != 1000 {
		t.Fatalf("last_seen missing: %v", last)
	}
	e.Handle(&events.Presence{From: jid})
	if v, _ := last["last_seen"].(*int64); v != nil {
		t.Fatalf("online keeps last_seen: %v", last)
	}
	e.ForgetOnline()
	if v, _ := last["online"].(*bool); v != nil {
		t.Fatalf("online not forgotten: %v", last)
	}
	e.Handle(&events.Presence{From: jid, Unavailable: true})
	if v, _ := last["last_seen"].(*int64); v != nil {
		t.Fatalf("invented last_seen: %v", last)
	}
	e.Handle(&events.Disconnected{})
	if e.presence != nil {
		t.Fatal("disconnect keeps presence")
	}
}
