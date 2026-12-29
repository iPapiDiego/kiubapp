package waclient

import (
	"context"
	"errors"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

type fix1DReceiptDouble struct {
	connection
	calls [][]types.MessageID
	kinds []types.ReceiptType
}

func (d *fix1DReceiptDouble) isConnected() bool { return true }
func (d *fix1DReceiptDouble) disconnect()       {}
func (d *fix1DReceiptDouble) markRead(_ context.Context, ids []types.MessageID, _ time.Time, _, _ types.JID, kind ...types.ReceiptType) error {
	copied := append([]types.MessageID(nil), ids...)
	d.calls = append(d.calls, copied)
	d.kinds = append(d.kinds, kind...)
	return nil
}

func seedWaiting(t *testing.T, c *Client, jid types.JID, id string, ts int64) {
	t.Helper()
	m := store.Message{ID: id, ChatJID: jid.String(), SenderJID: jid.String(), Kind: "waiting", Timestamp: ts}
	if err := c.chats.PutMessage(m); err != nil {
		t.Fatal(err)
	}
	if _, err := c.chats.UpdateIncoming(jid.String(), m, true, func(chat *store.Chat) {
		chat.Last = &store.Last{ID: id, Timestamp: ts, Preview: "Esperando el mensaje"}
	}); err != nil {
		t.Fatal(err)
	}
}

func TestFix1DReciboDeEsperaNoSeEnviaYElRealCuentaYSeEnvia(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	d := &fix1DReceiptDouble{}
	c.client = d
	jid := types.NewJID("123", types.DefaultUserServer)
	seedWaiting(t, c, jid, "w1", 100)
	if chat, _ := c.chats.Get(jid.String()); chat.Unread != 1 {
		t.Fatalf("preparación unread = %d", chat.Unread)
	}
	if _, err := c.Conversation("mark_read", protocol.Conversation{ChatJID: jid.String()}); err != nil {
		t.Fatalf("mark_read con espera: %v", err)
	}
	if chat, _ := c.chats.Get(jid.String()); chat.Unread != 0 {
		t.Fatalf("unread tras abrir con espera = %d", chat.Unread)
	}
	if len(d.calls) != 0 {
		t.Fatalf("se envió recibo de una espera: %v", d.calls)
	}
	if ids, _ := c.chats.PendingReceipts(jid.String()); len(ids) != 1 || ids[0] != "w1" {
		t.Fatalf("recibos pendientes = %v", ids)
	}
	// Llega el real con la misma id: cuenta 1 aunque la marca ya haya pasado y sigue apuntado.
	info := types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, Sender: jid}, ID: "w1", Timestamp: time.Unix(100, 0)}
	c.syncer.Handle(&events.Message{Info: info, Message: &waE2E.Message{Conversation: proto.String("hola")}})
	if chat, _ := c.chats.Get(jid.String()); chat.Unread != 1 {
		t.Fatalf("unread tras el real = %d", chat.Unread)
	}
	if ids, _ := c.chats.PendingReceipts(jid.String()); len(ids) != 1 || ids[0] != "w1" {
		t.Fatalf("el recibo pendiente se perdió al llegar el real: %v", ids)
	}
	if _, err := c.Conversation("mark_read", protocol.Conversation{ChatJID: jid.String()}); err != nil {
		t.Fatal(err)
	}
	if chat, _ := c.chats.Get(jid.String()); chat.Unread != 0 {
		t.Fatalf("unread tras leer el real = %d", chat.Unread)
	}
	if len(d.calls) != 1 || len(d.calls[0]) != 1 || d.calls[0][0] != "w1" {
		t.Fatalf("recibos enviados = %v", d.calls)
	}
	if ids, _ := c.chats.PendingReceipts(jid.String()); len(ids) != 0 {
		t.Fatalf("el recibo pendiente no se borró al enviarse: %v", ids)
	}
}

func TestFix1DReadSelfDeEsperaQuitaPendienteSinContar(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	c.client = &fix1DReceiptDouble{}
	jid := types.NewJID("123", types.DefaultUserServer)
	seedWaiting(t, c, jid, "w1", 100)
	if _, err := c.Conversation("mark_read", protocol.Conversation{ChatJID: jid.String()}); err != nil {
		t.Fatal(err)
	}
	me := types.NewJID("999", types.DefaultUserServer)
	c.syncer.Handle(&events.Receipt{
		MessageSource: types.MessageSource{Chat: jid, Sender: me, IsFromMe: true},
		MessageIDs:    []types.MessageID{"w1"}, Type: types.ReceiptTypeReadSelf, Timestamp: time.Now(),
	})
	if ids, _ := c.chats.PendingReceipts(jid.String()); len(ids) != 0 {
		t.Fatalf("read-self no quitó el pendiente: %v", ids)
	}
	info := types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, Sender: jid}, ID: "w1", Timestamp: time.Unix(100, 0)}
	c.syncer.Handle(&events.Message{Info: info, Message: &waE2E.Message{Conversation: proto.String("hola")}})
	if chat, _ := c.chats.Get(jid.String()); chat.Unread != 0 {
		t.Fatalf("el real contó tras read-self: %d", chat.Unread)
	}
}

func TestFix1DMarkChatAsReadCubreEsperaYQuitaPendiente(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	c.client = &fix1DReceiptDouble{}
	jid := types.NewJID("123", types.DefaultUserServer)
	seedWaiting(t, c, jid, "w1", 100)
	if _, err := c.Conversation("mark_read", protocol.Conversation{ChatJID: jid.String()}); err != nil {
		t.Fatal(err)
	}
	c.syncer.Handle(&events.MarkChatAsRead{
		JID: jid, Timestamp: time.Unix(100, 0),
		Action: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(true)},
	})
	if ids, _ := c.chats.PendingReceipts(jid.String()); len(ids) != 0 {
		t.Fatalf("MarkChatAsRead no quitó el pendiente: %v", ids)
	}
	info := types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, Sender: jid}, ID: "w1", Timestamp: time.Unix(100, 0)}
	c.syncer.Handle(&events.Message{Info: info, Message: &waE2E.Message{Conversation: proto.String("hola")}})
	if chat, _ := c.chats.Get(jid.String()); chat.Unread != 0 {
		t.Fatalf("el real contó tras MarkChatAsRead: %d", chat.Unread)
	}
}

func TestFix1DPendienteRespetaConfirmacionesDeLecturaApagadas(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	d := &fix1DReceiptDouble{}
	c.client = d
	jid := types.NewJID("123", types.DefaultUserServer)
	seedWaiting(t, c, jid, "w1", 100)
	if _, err := c.Conversation("mark_read", protocol.Conversation{ChatJID: jid.String()}); err != nil {
		t.Fatal(err)
	}
	info := types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, Sender: jid}, ID: "w1", Timestamp: time.Unix(100, 0)}
	c.syncer.Handle(&events.Message{Info: info, Message: &waE2E.Message{Conversation: proto.String("hola")}})
	off := false
	if _, err := c.Conversation("mark_read", protocol.Conversation{ChatJID: jid.String(), ReadReceipts: &off}); err != nil {
		t.Fatal(err)
	}
	if len(d.kinds) != 1 || d.kinds[0] != types.ReceiptTypeReadSelf {
		t.Fatalf("tipo de recibo = %v", d.kinds)
	}
	if ids, _ := c.chats.PendingReceipts(jid.String()); len(ids) != 0 {
		t.Fatalf("pendientes tras read-self = %v", ids)
	}
}

func TestFix1DUnreadBatchesIncluyePrimeroLosPendientesYaReales(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	jid := types.NewJID("123", types.DefaultUserServer)
	senderA := types.NewJID("111", types.DefaultUserServer).String()
	senderB := types.NewJID("222", types.DefaultUserServer).String()
	put := func(id, sender string, ts int64) {
		if err := c.chats.PutMessage(store.Message{
			ID: id, ChatJID: jid.String(), SenderJID: sender, Kind: "text", Timestamp: ts,
		}); err != nil {
			t.Fatal(err)
		}
	}
	put("viejo-pendiente", senderA, 100)
	put("reciente-1", senderB, 200)
	put("reciente-2", senderB, 300)
	if err := c.chats.RecordPendingReceipts(jid.String(), []string{"viejo-pendiente"}); err != nil {
		t.Fatal(err)
	}
	batches, marked, _, err := c.unreadBatches(jid, 3)
	if err != nil {
		t.Fatal(err)
	}
	if marked != 3 || len(batches) != 2 || len(batches[0].ids) != 1 || batches[0].ids[0] != "viejo-pendiente" {
		t.Fatalf("lotes = %+v marked = %d", batches, marked)
	}
}

func TestGroupAdminUnaSolaConsultaCompartida(t *testing.T) {
	group := types.NewJID("g1", types.GroupServer)
	admin := types.NewJID("a1", types.DefaultUserServer)
	calls := 0
	called := make(chan struct{}, 8)
	release := make(chan struct{})
	verifier := newGroupAdminVerifier(func(context.Context, types.JID) (*types.GroupInfo, error) {
		calls++
		called <- struct{}{}
		<-release
		return &types.GroupInfo{Participants: []types.GroupParticipant{{JID: admin, IsAdmin: true}}}, nil
	})
	const n = 8
	results := make(chan bool, n)
	for i := 0; i < n; i++ {
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			results <- verifier.check(ctx, group, []types.JID{admin})
		}()
	}
	<-called
	time.Sleep(30 * time.Millisecond)
	if calls != 1 {
		t.Fatalf("consultas en vuelo = %d", calls)
	}
	close(release)
	for i := 0; i < n; i++ {
		select {
		case ok := <-results:
			if !ok {
				t.Fatal("un espera recibió no administrador")
			}
		case <-time.After(2 * time.Second):
			t.Fatal("una espera no terminó")
		}
	}
	if calls != 1 {
		t.Fatalf("consultas totales = %d, se esperaba 1", calls)
	}
}

func TestGroupAdminSinTurnoEsperaDentroDelPlazo(t *testing.T) {
	admin := types.NewJID("a1", types.DefaultUserServer)
	verifier := newGroupAdminVerifier(func(_ context.Context, g types.JID) (*types.GroupInfo, error) {
		return &types.GroupInfo{Participants: []types.GroupParticipant{{JID: admin, IsAdmin: true}}}, nil
	})
	const n = 5
	results := make(chan bool, n)
	for i := 0; i < n; i++ {
		group := types.NewJID("g"+string(rune('0'+i)), types.GroupServer)
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			results <- verifier.check(ctx, group, []types.JID{admin})
		}()
	}
	for i := 0; i < n; i++ {
		if !<-results {
			t.Fatal("sin turno respondió no administrador")
		}
	}
}

func TestGroupAdminFalloInvalidacionYPlazoNoConceden(t *testing.T) {
	t.Run("error compartido", func(t *testing.T) {
		group := types.NewJID("g2", types.GroupServer)
		admin := types.NewJID("a1", types.DefaultUserServer)
		calls := 0
		release := make(chan struct{})
		called := make(chan struct{}, 4)
		verifier := newGroupAdminVerifier(func(context.Context, types.JID) (*types.GroupInfo, error) {
			calls++
			called <- struct{}{}
			<-release
			return nil, errors.New("unavailable")
		})
		results := make(chan bool, 2)
		for i := 0; i < 2; i++ {
			go func() { results <- verifier.check(context.Background(), group, []types.JID{admin}) }()
		}
		<-called
		time.Sleep(30 * time.Millisecond)
		close(release)
		for i := 0; i < 2; i++ {
			if <-results {
				t.Fatal("un error concedió permiso")
			}
		}
		if calls != 1 {
			t.Fatalf("consultas = %d", calls)
		}
	})
	t.Run("invalidación en vuelo", func(t *testing.T) {
		group := types.NewJID("g3", types.GroupServer)
		admin := types.NewJID("a1", types.DefaultUserServer)
		calls := 0
		called := make(chan struct{}, 2)
		release := make(chan struct{})
		verifier := newGroupAdminVerifier(func(context.Context, types.JID) (*types.GroupInfo, error) {
			calls++
			called <- struct{}{}
			<-release
			return &types.GroupInfo{Participants: []types.GroupParticipant{{JID: admin, IsAdmin: true}}}, nil
		})
		result := make(chan bool, 1)
		go func() { result <- verifier.check(context.Background(), group, []types.JID{admin}) }()
		<-called
		verifier.invalidate(group)
		close(release)
		if <-result {
			t.Fatal("una invalidación concedió permiso")
		}
	})
	t.Run("plazo vencido", func(t *testing.T) {
		group := types.NewJID("g4", types.GroupServer)
		admin := types.NewJID("a1", types.DefaultUserServer)
		verifier := newGroupAdminVerifier(func(ctx context.Context, _ types.JID) (*types.GroupInfo, error) {
			<-ctx.Done()
			return nil, ctx.Err()
		})
		ctx, cancel := context.WithTimeout(context.Background(), 40*time.Millisecond)
		defer cancel()
		if verifier.check(ctx, group, []types.JID{admin}) {
			t.Fatal("un plazo vencido concedió permiso")
		}
	})
}

func TestCloseCancelaVerificacionesPendientesAntesDeEsperar(t *testing.T) {
	c, err := Open(t.TempDir(), func(string, any) {})
	if err != nil {
		t.Fatal(err)
	}
	c.client = &fakeConnection{}
	group := types.NewJID("123", types.GroupServer)
	ana := types.NewJID("111", types.DefaultUserServer)
	luis := types.NewJID("222", types.DefaultUserServer)
	if _, err = c.chats.Update(group.String(), func(chat *store.Chat) {
		chat.Kind = "group"
		chat.Name = "Grupo"
	}); err != nil {
		t.Fatal(err)
	}
	pending := make(chan func(bool), 1)
	c.syncer.VerifyGroupAdmin = func(_ types.MessageInfo, done func(bool)) { pending <- done }
	revoke := &events.Message{
		Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: group, Sender: luis, IsGroup: true}, ID: "b1", Timestamp: time.Now()},
		Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
			Type: waE2E.ProtocolMessage_REVOKE.Enum(), Key: &waCommon.MessageKey{ID: proto.String("m1")},
		}},
	}
	c.syncer.Handle(revoke)
	<-pending
	started := make(chan struct{})
	go func() {
		c.onConnectionEvent(1, &events.Message{
			Info:    types.MessageInfo{MessageSource: types.MessageSource{Chat: group, Sender: ana, IsGroup: true}, ID: "m1", Timestamp: time.Now()},
			Message: &waE2E.Message{Conversation: proto.String("original")},
		})
		close(started)
	}()
	waitFor(t, func() bool {
		select {
		case <-c.operations.idle():
			return false
		default:
			return true
		}
	})
	closed := make(chan struct{})
	go func() { c.Close(); close(closed) }()
	select {
	case <-closed:
	case <-time.After(500 * time.Millisecond):
		t.Fatal("Close esperó a la verificación pendiente")
	}
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("el manejador no terminó")
	}
}
