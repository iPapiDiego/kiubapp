package sync

import (
	"testing"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

func TestGroupsNeverEmitOnlinePresence(t *testing.T) {
	emitted := make([]map[string]any, 0)
	e := Engine{Emit: func(_ string, value any) {
		emitted = append(emitted, value.(map[string]any))
	}}
	defer e.ClearPresence()
	group := types.NewJID("123", types.GroupServer)
	e.Handle(&events.Presence{From: group})
	if len(emitted) != 0 || e.presence != nil {
		t.Fatal("group emitted online presence")
	}
	e.Handle(&events.ChatPresence{MessageSource: types.MessageSource{Chat: group}, State: types.ChatPresenceComposing})
	if len(emitted) != 1 {
		t.Fatalf("group typing not emitted: %+v", emitted)
	}
	last := emitted[len(emitted)-1]
	online, _ := last["online"].(*bool)
	if last["jid"] != group.String() || last["typing"] != true || online != nil {
		t.Fatalf("group typing leaked online: %+v", last)
	}
	e.Handle(&events.ChatPresence{MessageSource: types.MessageSource{Chat: group}, State: types.ChatPresencePaused})
	last = emitted[len(emitted)-1]
	online, _ = last["online"].(*bool)
	if last["typing"] != false || online != nil {
		t.Fatalf("group paused leaked online: %+v", last)
	}
	for _, jid := range []types.JID{types.NewJID("456", types.NewsletterServer), types.NewJID("789", types.BroadcastServer)} {
		count := len(emitted)
		e.Handle(&events.ChatPresence{MessageSource: types.MessageSource{Chat: jid}, State: types.ChatPresenceComposing})
		e.Handle(&events.Presence{From: jid})
		if len(emitted) != count {
			t.Fatalf("%s emitted presence", jid)
		}
	}
	direct := types.NewJID("51912942303", types.DefaultUserServer)
	e.Handle(&events.Presence{From: direct})
	if len(emitted) == 0 {
		t.Fatal("direct online presence missing")
	}
	last = emitted[len(emitted)-1]
	if last["jid"] != direct.String() || last["online"] == nil || !*last["online"].(*bool) {
		t.Fatalf("direct online presence = %+v", last)
	}
}
