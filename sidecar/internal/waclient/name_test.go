package waclient

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waVnameCert"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

type nameEvents struct {
	mu      sync.Mutex
	upserts map[string]int
}

func (n *nameEvents) count(jid types.JID) int {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.upserts[jid.String()]
}

// nameClient usa el almacén real de whatsmeow con una cuenta sintética.
func nameClient(t *testing.T) (*Client, *whatsmeow.Client, *nameEvents) {
	t.Helper()
	seen := &nameEvents{upserts: map[string]int{}}
	c, err := Open(t.TempDir(), func(name string, data any) {
		if payload, ok := data.(map[string]any); ok && name == "chat_upsert" {
			if chat, ok := payload["chat"].(store.Chat); ok {
				seen.mu.Lock()
				seen.upserts[chat.JID]++
				seen.mu.Unlock()
			}
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.Close)
	cli := c.currentWA()
	own := types.NewADJID("51900000000", 0, 1)
	cli.Store.ID = &own
	cli.Store.Account = &waAdv.ADVSignedDeviceIdentity{Details: []byte{1}, AccountSignature: make([]byte, 64), AccountSignatureKey: make([]byte, 32), DeviceSignature: make([]byte, 64)}
	if err := c.container.PutDevice(context.Background(), cli.Store); err != nil {
		t.Fatal(err)
	}
	c.names.quiet, c.names.pause = 40*time.Millisecond, time.Millisecond
	return c, cli, seen
}

func phone(user string) types.JID { return types.NewJID(user, types.DefaultUserServer) }

func putChat(t *testing.T, c *Client, jid types.JID, name string) {
	t.Helper()
	if _, err := c.chats.Update(jid.String(), func(chat *store.Chat) {
		chat.Name = name
		chat.Last = &store.Last{Timestamp: 1, ID: "m1"}
	}); err != nil {
		t.Fatal(err)
	}
}

func chatName(t *testing.T, c *Client, jid types.JID) string {
	t.Helper()
	chat, err := c.chats.Get(jid.String())
	if err != nil {
		t.Fatal(err)
	}
	return chat.Name
}

func eventually(t *testing.T, ok func() bool) {
	t.Helper()
	for deadline := time.Now().Add(2 * time.Second); !ok(); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("condition not reached")
		}
	}
}

func TestHistoryBlocksRefreshNamesOnce(t *testing.T) {
	c, cli, seen := nameClient(t)
	jid := phone("51911111111")
	putChat(t, c, jid, "+51 911 111 111")
	// whatsmeow guarda el nombre del bloque sin emitir ningún evento.
	if _, _, err := cli.Store.Contacts.PutPushName(context.Background(), jid, "Rosa"); err != nil {
		t.Fatal(err)
	}
	c.historyDownload = func(context.Context, *waE2E.HistorySyncNotification) (*waHistorySync.HistorySync, error) {
		return &waHistorySync.HistorySync{SyncType: waHistorySync.HistorySync_PUSH_NAME.Enum()}, nil
	}
	data, err := proto.Marshal(&waE2E.HistorySyncNotification{})
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"a", "b", "c"} {
		c.processPendingHistory(context.Background(), store.PendingHistory{ID: id, Data: data})
	}
	eventually(t, func() bool { return chatName(t, c, jid) == "Rosa" })
	time.Sleep(150 * time.Millisecond)
	// Una pasada avisa dos veces del mismo chat: por contacto y por chat.
	if got := seen.count(jid); got != 2 {
		t.Fatalf("upserts = %d, want a single grouped pass (2)", got)
	}
}

func TestContactNameOrder(t *testing.T) {
	for _, tc := range []struct {
		info types.ContactInfo
		want string
	}{
		{types.ContactInfo{FullName: ".", PushName: "Ana", BusinessName: "Tienda"}, "."},
		{types.ContactInfo{PushName: "Ana", BusinessName: "Tienda"}, "Ana"},
		{types.ContactInfo{PushName: "~", BusinessName: "Tienda"}, "Tienda"},
		{types.ContactInfo{PushName: "-"}, ""},
	} {
		if got := preferredContactName([]types.ContactInfo{tc.info}); got != tc.want {
			t.Errorf("name(%+v) = %q, want %q", tc.info, got, tc.want)
		}
	}
}

func TestReconcileReplacesStoredSymbolName(t *testing.T) {
	c, cli, _ := nameClient(t)
	ctx := context.Background()
	public, agenda := phone("51922222222"), phone("51933333333")
	putChat(t, c, public, ".")
	putChat(t, c, agenda, "~")
	if _, _, err := cli.Store.Contacts.PutPushName(ctx, public, "."); err != nil {
		t.Fatal(err)
	}
	if err := cli.Store.Contacts.PutContactName(ctx, agenda, "~", "~"); err != nil {
		t.Fatal(err)
	}
	c.reconcileContacts(ctx, cli)
	if got := chatName(t, c, public); got != "+51 922 222 222" {
		t.Fatalf("public symbol name = %q", got)
	}
	if got := chatName(t, c, agenda); got != "~" {
		t.Fatalf("agenda name = %q", got)
	}
}

func TestReconcileRenamesStoredSymbolCalls(t *testing.T) {
	c, _, _ := nameClient(t)
	jid := phone("51922222222")
	putChat(t, c, jid, ".")
	for id, name := range map[string]string{"c1": ".", "c2": "Nombre de entonces"} {
		if err := c.chats.PutCall(store.Call{ID: id, ChatJID: jid.String(), Name: name, Direction: "in", Kind: "voice", Timestamp: 10}); err != nil {
			t.Fatal(err)
		}
	}
	c.reconcile(jid, "", types.LocalChatSettings{})
	calls, err := c.chats.ChatCalls(jid.String())
	if err != nil || len(calls) != 2 {
		t.Fatal(calls, err)
	}
	for _, call := range calls {
		want := map[string]string{"c1": "+51 922 222 222", "c2": "Nombre de entonces"}[call.ID]
		if call.Name != want {
			t.Errorf("call %s = %q, want %q", call.ID, call.Name, want)
		}
	}
}

func TestBusinessNameEventRenamesChat(t *testing.T) {
	c, cli, _ := nameClient(t)
	jid := phone("51944444444")
	putChat(t, c, jid, "+51 944 444 444")
	if _, _, err := cli.Store.Contacts.PutBusinessName(context.Background(), jid, "Panadería"); err != nil {
		t.Fatal(err)
	}
	c.syncer.Handle(&events.BusinessName{JID: jid, NewBusinessName: "Panadería"})
	if got := chatName(t, c, jid); got != "Panadería" {
		t.Fatalf("name = %q", got)
	}
}

type lookupFake struct {
	mu      sync.Mutex
	batches [][]types.JID
	err     error
}

func (f *lookupFake) userInfo(_ context.Context, jids []types.JID) (map[types.JID]types.UserInfo, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.batches = append(f.batches, jids)
	out := map[types.JID]types.UserInfo{}
	for _, jid := range jids {
		if jid.User == "51955555555" {
			out[jid] = types.UserInfo{VerifiedName: &types.VerifiedName{Details: &waVnameCert.VerifiedNameCertificate_Details{VerifiedName: proto.String("Ferretería")}}}
		}
	}
	return out, f.err
}

func (f *lookupFake) asked() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	total := 0
	for _, batch := range f.batches {
		total += len(batch)
	}
	return total
}

func lookupIdle(c *Client) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return !c.names.looking
}

func TestNameLookupAsksOnlyUnnamedDirectChatsOnce(t *testing.T) {
	c, cli, _ := nameClient(t)
	f := &lookupFake{}
	c.names.userInfo = f.userInfo
	business := phone("51955555555")
	putChat(t, c, business, "+51 955 555 555")
	for i := range 24 {
		putChat(t, c, phone("519660000"+string(rune('0'+i/10))+string(rune('0'+i%10))), "")
	}
	named := phone("51977777777")
	putChat(t, c, named, "Luis")
	if _, _, err := cli.Store.Contacts.PutPushName(context.Background(), named, "Luis"); err != nil {
		t.Fatal(err)
	}
	putChat(t, c, types.NewJID("123", types.GroupServer), "")

	c.startNameLookup()
	eventually(t, func() bool { return lookupIdle(c) })
	if got := f.asked(); got != 25 {
		t.Fatalf("asked %d, want 25", got)
	}
	for _, batch := range f.batches {
		if len(batch) > nameBatch {
			t.Fatalf("batch of %d", len(batch))
		}
	}
	if got := chatName(t, c, business); got != "Ferretería" {
		t.Fatalf("business name = %q", got)
	}
	c.startNameLookup()
	eventually(t, func() bool { return lookupIdle(c) })
	if got := f.asked(); got != 25 {
		t.Fatalf("asked again: %d", got)
	}
}

func TestNameLookupStopsAfterErrorUntilNextConnection(t *testing.T) {
	c, _, _ := nameClient(t)
	f := &lookupFake{err: errors.New("rate limit")}
	c.names.userInfo = f.userInfo
	putChat(t, c, phone("51988888888"), "")
	for range 2 {
		c.startNameLookup()
		eventually(t, func() bool { return lookupIdle(c) })
	}
	if len(f.batches) != 1 {
		t.Fatalf("calls = %d, want 1", len(f.batches))
	}
	c.resetNameLookup()
	c.startNameLookup()
	eventually(t, func() bool { return lookupIdle(c) })
	if len(f.batches) != 2 {
		t.Fatalf("calls after reconnect = %d, want 2", len(f.batches))
	}
}
