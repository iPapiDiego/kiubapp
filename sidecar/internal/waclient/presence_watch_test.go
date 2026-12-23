package waclient

import (
	"context"
	"testing"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	chatsync "whatsapp-app/sidecar/internal/sync"
)

type presenceDouble struct {
	connection
	connected bool
	lid       types.JID
	calls     []string
}

func (d *presenceDouble) isConnected() bool { return d.connected }
func (d *presenceDouble) sendPresence(_ context.Context, state types.Presence) error {
	d.calls = append(d.calls, "presence:"+string(state))
	return nil
}
func (d *presenceDouble) subscribePresence(_ context.Context, jid types.JID) error {
	d.calls = append(d.calls, "subscribe:"+jid.String())
	return nil
}
func (d *presenceDouble) lidFor(context.Context, types.JID) types.JID { return d.lid }

func watchClient(d *presenceDouble) *Client {
	ctx := context.Background()
	return &Client{ctx: ctx, operations: newOperationGate(ctx), client: d, syncer: &chatsync.Engine{Emit: func(string, any) {}}}
}

var (
	watchedPN  = types.NewJID("34600000001", types.DefaultUserServer)
	watchedLID = types.NewJID("900000001", types.HiddenUserServer)
)

func TestPresenceSubscribesByLID(t *testing.T) {
	d := &presenceDouble{connected: true, lid: watchedLID}
	c := watchClient(d)
	if err := c.watchPresence(context.Background(), watchedPN); err != nil {
		t.Fatal(err)
	}
	if len(d.calls) != 1 || d.calls[0] != "subscribe:"+watchedLID.String() {
		t.Fatalf("calls = %v", d.calls)
	}
}

func TestPresenceResubscribesAfterBecomingAvailable(t *testing.T) {
	d := &presenceDouble{}
	c := watchClient(d)
	// Elegido antes de conectar: falla, pero se recuerda.
	if err := c.watchPresence(context.Background(), watchedPN); err == nil {
		t.Fatal("expected unavailable")
	}
	d.connected = true
	for range 2 {
		if err := c.SetPresence(true); err != nil {
			t.Fatal(err)
		}
	}
	want := []string{"presence:available", "subscribe:" + watchedPN.String(), "presence:available", "subscribe:" + watchedPN.String()}
	if len(d.calls) != len(want) {
		t.Fatalf("calls = %v", d.calls)
	}
	for i := range want {
		if d.calls[i] != want[i] {
			t.Fatalf("calls = %v", d.calls)
		}
	}
	d.calls = nil
	if err := c.SetPresence(false); err != nil || len(d.calls) != 1 {
		t.Fatalf("unavailable must not subscribe: %v %v", d.calls, err)
	}
}

func TestPresenceIgnoresGroups(t *testing.T) {
	d := &presenceDouble{connected: true}
	c := watchClient(d)
	if err := c.watchPresence(context.Background(), types.NewJID("1", types.GroupServer)); err != nil || len(d.calls) != 0 {
		t.Fatalf("calls = %v %v", d.calls, err)
	}
}

func TestDeliveryAsksPhoneForUndecryptableMessages(t *testing.T) {
	cli := &whatsmeow.Client{}
	configureDelivery(cli)
	if !cli.AutomaticMessageRerequestFromPhone {
		t.Fatal("phone rerequest disabled")
	}
}
