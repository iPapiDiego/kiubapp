package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

type callEvent struct {
	name string
	data map[string]any
}

var (
	callPeer = types.NewJID("34600000001", types.DefaultUserServer)
	callNow  = time.Unix(1_800_000_000, 0)
)

func callEngine(t *testing.T) (*Engine, *store.Store, *[]callEvent) {
	t.Helper()
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	seen := &[]callEvent{}
	e := &Engine{Store: s, Now: func() time.Time { return callNow }, Emit: func(name string, data any) {
		m, _ := data.(map[string]any)
		*seen = append(*seen, callEvent{name, m})
	}}
	return e, s, seen
}

func count(seen []callEvent, name string) (n int) {
	for _, e := range seen {
		if e.name == name {
			n++
		}
	}
	return
}

func meta(id string, at time.Time) types.BasicCallMeta {
	return types.BasicCallMeta{From: callPeer, CallID: id, Timestamp: at}
}

func logged(e *Engine, id string, result waSyncAction.CallLogRecord_CallResult, start int64, duration *int64) {
	r := &waSyncAction.CallLogRecord{CallID: proto.String(id), CallCreatorJID: proto.String(callPeer.String()), IsIncoming: proto.Bool(true), CallResult: result.Enum(), StartTime: proto.Int64(start), Duration: duration}
	e.Handle(&events.AppState{SyncActionValue: &waSyncAction.SyncActionValue{CallLogAction: &waSyncAction.CallLogAction{CallLogRecord: r}}})
}

func TestOldOfferIsRecordedButSilent(t *testing.T) {
	e, s, seen := callEngine(t)
	e.Handle(&events.CallOffer{BasicCallMeta: meta("old", callNow.Add(-2*time.Minute))})
	if _, err := s.GetCall("old"); err != nil || count(*seen, "call_incoming") != 0 || count(*seen, "call_log") != 1 {
		t.Fatal(err, *seen)
	}
}

func TestDoubleOfferRingsOnce(t *testing.T) {
	e, _, seen := callEngine(t)
	e.Handle(&events.CallOffer{BasicCallMeta: meta("a", callNow)})
	e.Handle(&events.CallOfferNotice{BasicCallMeta: meta("a", callNow), Media: "audio"})
	if count(*seen, "call_incoming") != 1 {
		t.Fatal(*seen)
	}
	for _, ev := range *seen {
		if ev.name == "call_incoming" && (ev.data["call_id"] != "a" || ev.data["muted"] != false) {
			t.Fatal(ev.data)
		}
	}
}

func TestMutedChatIsReported(t *testing.T) {
	e, s, seen := callEngine(t)
	if _, err := s.Update(callPeer.String(), func(c *store.Chat) { c.Muted = true }); err != nil {
		t.Fatal(err)
	}
	e.Handle(&events.CallOffer{BasicCallMeta: meta("m", callNow)})
	for _, ev := range *seen {
		if ev.name == "call_incoming" && ev.data["muted"] == true {
			return
		}
	}
	t.Fatal(*seen)
}

func TestCallEndAndAnsweredElsewhere(t *testing.T) {
	cases := []struct {
		event     any
		reason    string
		direction string
	}{
		{&events.CallTerminate{BasicCallMeta: meta("c", callNow)}, "terminated", "missed"},
		{&events.CallTerminate{BasicCallMeta: meta("c", callNow), Reason: "accepted_elsewhere"}, "accepted_elsewhere", "in"},
		{&events.CallAccept{BasicCallMeta: meta("c", callNow)}, "accepted_elsewhere", "in"},
		{&events.CallReject{BasicCallMeta: meta("c", callNow)}, "rejected", "in"},
	}
	for _, tc := range cases {
		e, s, seen := callEngine(t)
		e.Handle(&events.CallOffer{BasicCallMeta: meta("c", callNow)})
		e.Handle(tc.event)
		c, err := s.GetCall("c")
		if err != nil || c.Direction != tc.direction {
			t.Fatal(tc.reason, c.Direction, err)
		}
		found := false
		for _, ev := range *seen {
			found = found || ev.name == "call_ended" && ev.data["call_id"] == "c" && ev.data["reason"] == tc.reason
		}
		if !found {
			t.Fatal(tc.reason, *seen)
		}
	}
}

func TestOtherParticipantDoesNotEndGroupCall(t *testing.T) {
	e, _, seen := callEngine(t)
	e.OwnJID = func() types.JID { return types.NewJID("34600000009", types.DefaultUserServer) }
	m := meta("g", callNow)
	m.GroupJID = types.NewJID("123", types.GroupServer)
	e.Handle(&events.CallOffer{BasicCallMeta: m})
	e.Handle(&events.CallAccept{BasicCallMeta: m})
	if count(*seen, "call_ended") != 0 {
		t.Fatal(*seen)
	}
}

func TestLogRulesOverOfferNeverTheReverse(t *testing.T) {
	e, s, seen := callEngine(t)
	e.Handle(&events.CallOffer{BasicCallMeta: meta("l", callNow)})
	logged(e, "l", waSyncAction.CallLogRecord_CONNECTED, callNow.Unix(), proto.Int64(300))
	e.Handle(&events.CallOfferNotice{BasicCallMeta: meta("l", callNow), Media: "audio"})
	e.Handle(&events.CallTerminate{BasicCallMeta: meta("l", callNow)})
	c, err := s.GetCall("l")
	if err != nil || c.Direction != "in" || c.Duration == nil || *c.Duration != 300 || count(*seen, "call_incoming") != 1 {
		t.Fatal(c, err)
	}
	// Un registro repetido no vuelve a publicar la fila.
	before := count(*seen, "call_log")
	logged(e, "l", waSyncAction.CallLogRecord_CONNECTED, callNow.Unix(), proto.Int64(300))
	if count(*seen, "call_log") != before {
		t.Fatal("duplicate publish")
	}
}

func TestMillisecondRecordsBecomeSeconds(t *testing.T) {
	e, s, _ := callEngine(t)
	logged(e, "ms", waSyncAction.CallLogRecord_CONNECTED, callNow.UnixMilli(), proto.Int64(300_000))
	c, err := s.GetCall("ms")
	if err != nil || c.Timestamp != callNow.Unix() || *c.Duration != 300 {
		t.Fatal(c, err)
	}
}

func endedData(seen []callEvent) (out []map[string]any) {
	for _, ev := range seen {
		if ev.name == "call_ended" {
			out = append(out, ev.data)
		}
	}
	return
}

func TestMissedOnlyWhenNobodyAnsweredOrRejected(t *testing.T) {
	e, _, seen := callEngine(t)
	e.Handle(&events.CallOffer{BasicCallMeta: meta("t", callNow)})
	e.Handle(&events.CallTerminate{BasicCallMeta: meta("t", callNow)})
	e.Handle(&events.CallOffer{BasicCallMeta: meta("r", callNow)})
	e.CallRejected("r")
	e.Handle(&events.CallTerminate{BasicCallMeta: meta("r", callNow)})
	e.Handle(&events.CallOffer{BasicCallMeta: meta("x", callNow)})
	e.Handle(&events.CallTerminate{BasicCallMeta: meta("x", callNow), Reason: "rejected_elsewhere"})
	for _, data := range endedData(*seen) {
		if data["missed"] != (data["call_id"] == "t") {
			t.Fatal(data)
		}
	}
}

func TestOldRecordNeverRevivesADeletedChat(t *testing.T) {
	e, s, _ := callEngine(t)
	logged(e, "old", waSyncAction.CallLogRecord_MISSED, callNow.Add(-48*time.Hour).Unix(), nil)
	if _, err := s.Get(callPeer.String()); err == nil {
		t.Fatal("old record created a chat")
	}
	logged(e, "new", waSyncAction.CallLogRecord_MISSED, callNow.Unix(), nil)
	if _, err := s.Get(callPeer.String()); err != nil {
		t.Fatal(err)
	}
}
