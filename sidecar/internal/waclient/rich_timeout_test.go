package waclient

import (
	"bytes"
	"context"
	"image"
	"image/jpeg"
	"os"
	"path/filepath"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
)

func TestRichTimeoutDurations(t *testing.T) {
	if richTimeoutForKind("sticker") != 3*time.Minute {
		t.Fatalf("sticker: %v", richTimeoutForKind("sticker"))
	}
	for _, kind := range []string{"poll", "location", "contact"} {
		if richTimeoutForKind(kind) != 25*time.Second {
			t.Fatalf("%s: %v", kind, richTimeoutForKind(kind))
		}
	}
	if richUploadTimeout != 3*time.Minute || richSendTimeout != 25*time.Second || statusPhotoTimeout != 3*time.Minute {
		t.Fatal("plazos inesperados")
	}
}

func blockingNet() *mediaNet {
	return &mediaNet{
		own: types.NewJID("999", types.DefaultUserServer),
		upload: func(ctx context.Context, _ []byte, _ whatsmeow.MediaType) (whatsmeow.UploadResponse, error) {
			<-ctx.Done()
			return whatsmeow.UploadResponse{}, ctx.Err()
		},
		send: func(ctx context.Context, _ types.JID, _ *waE2E.Message, _ ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
			<-ctx.Done()
			return whatsmeow.SendResponse{}, ctx.Err()
		},
	}
}

func shortCtx() (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.Background(), 30*time.Millisecond)
}

func TestSendAndRetryTimeoutMarksFailedAndKeepsID(t *testing.T) {
	c := richClient(t)
	args := pollArgs(t)
	ctx, cancel := shortCtx()
	_, err := c.sendRich(ctx, "send_poll", destJID(), args, blockingNet())
	cancel()
	if err == nil {
		t.Fatal("el envío colgado debía vencer")
	}
	oneRow(t, c, "failed")
	failed, err := c.chats.GetMessage(richDest, richMessageID)
	if err != nil || len(failed.RetryPayload) == 0 {
		t.Fatalf("fila fallida sin reintento: %+v %v", failed, err)
	}
	stored := &waE2E.Message{}
	if err := proto.Unmarshal(failed.RetryPayload, stored); err != nil || len(stored.GetMessageContextInfo().GetMessageSecret()) != 32 {
		t.Fatalf("secreto perdido: %v", err)
	}
	// Un reintento que también vence sigue fallido, con el mismo id.
	ctx, cancel = shortCtx()
	_, err = c.retryOutgoing(ctx, destJID(), richClientID, blockingNet())
	cancel()
	if err == nil {
		t.Fatal("el reintento colgado debía vencer")
	}
	oneRow(t, c, "failed")
	// Al reintentar con red sana sale una sola vez con el mismo id y secreto.
	f := &richFake{}
	if _, err := c.retryOutgoing(context.Background(), destJID(), richClientID, f.net()); err != nil {
		t.Fatal(err)
	}
	oneRow(t, c, "sent")
	if len(f.sent) != 1 || len(f.ids) != 1 || f.ids[0] != richMessageID {
		t.Fatalf("envíos %d %v", len(f.sent), f.ids)
	}
	if !bytes.Equal(f.sent[0].GetMessageContextInfo().GetMessageSecret(), stored.GetMessageContextInfo().GetMessageSecret()) {
		t.Fatal("cambió el secreto al reintentar")
	}
}

func TestStickerUploadTimeoutAndRetrySameID(t *testing.T) {
	c := richClient(t)
	sticker, err := c.importSticker(stickerFile(t))
	if err != nil {
		t.Fatal(err)
	}
	const clientID = "b4d278af-4338-4c13-9861-8902f7d0f40e"
	const messageID = "B4D278AF43384C1398618902F7D0F40E"
	args := richArgs(t, "send_sticker", map[string]any{
		"chat_jid": richDest, "client_id": clientID, "sticker_id": sticker.ID, "reply_to": nil,
	})
	ctx, cancel := shortCtx()
	_, err = c.sendRich(ctx, "send_sticker", destJID(), args, blockingNet())
	cancel()
	if err == nil {
		t.Fatal("la subida colgada debía vencer")
	}
	row, err := c.chats.GetMessage(richDest, messageID)
	if err != nil || row.Status == nil || *row.Status != "failed" {
		t.Fatalf("fila de sticker tras vencer: %+v %v", row, err)
	}
	// El reintento colgado también deja la misma fila fallida.
	ctx, cancel = shortCtx()
	_, err = c.retryOutgoing(ctx, destJID(), clientID, blockingNet())
	cancel()
	if err == nil {
		t.Fatal("el reintento colgado debía vencer")
	}
	row, _ = c.chats.GetMessage(richDest, messageID)
	if row.Status == nil || *row.Status != "failed" {
		t.Fatalf("sticker tras reintento vencido: %+v", row)
	}
	f := &richFake{}
	if _, err := c.retryOutgoing(context.Background(), destJID(), clientID, f.net()); err != nil {
		t.Fatal(err)
	}
	row, _ = c.chats.GetMessage(richDest, messageID)
	if row.Status == nil || *row.Status != "sent" {
		t.Fatalf("sticker tras reintento sano: %+v", row)
	}
	if len(f.sent) != 1 || len(f.ids) != 1 || f.ids[0] != messageID || len(f.kinds) != 1 || f.kinds[0] != whatsmeow.MediaImage {
		t.Fatalf("envíos sticker: %d %v %v", len(f.sent), f.ids, f.kinds)
	}
	page, _ := c.chats.ListMessages(richDest, 10, nil)
	if len(page.Messages) != 1 {
		t.Fatalf("duplicó la fila: %d", len(page.Messages))
	}
}

func statusJpeg(t *testing.T) string {
	t.Helper()
	var b bytes.Buffer
	if err := jpeg.Encode(&b, image.NewRGBA(image.Rect(0, 0, 8, 8)), nil); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "estado.jpg")
	if err := os.WriteFile(path, b.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestPostStatusPhotoTimeoutAndRetrySameID(t *testing.T) {
	c := richClient(t)
	path := statusJpeg(t)
	const clientID = "c4d278af-4338-4c13-9861-8902f7d0f40e"
	const messageID = "C4D278AF43384C1398618902F7D0F40E"
	args := protocol.F5Args{Path: &path, ClientID: proto.String(clientID)}
	own := types.NewJID("999", types.DefaultUserServer)
	ctx, cancel := shortCtx()
	_, err := c.postStatusPhoto(ctx, args, blockingNet())
	cancel()
	if err == nil {
		t.Fatal("la subida del estado colgada debía vencer")
	}
	if _, _, err := c.chats.Status(own.String(), messageID); err == nil {
		t.Fatal("no debía guardar estado tras vencer")
	}
	f := &richFake{}
	if _, err := c.postStatusPhoto(context.Background(), args, f.net()); err != nil {
		t.Fatal(err)
	}
	if len(f.uploaded) != 1 || len(f.sent) != 1 || len(f.ids) != 1 || f.ids[0] != messageID {
		t.Fatalf("publicación: %d %d %v", len(f.uploaded), len(f.sent), f.ids)
	}
	item, _, err := c.chats.Status(own.String(), messageID)
	if err != nil || item.Kind != "image" {
		t.Fatalf("estado tras reintento: %+v %v", item, err)
	}
	if _, err := c.postStatusPhoto(context.Background(), args, f.net()); err != nil {
		t.Fatal(err)
	}
	if len(f.uploaded) != 1 || len(f.sent) != 1 {
		t.Fatal("un reintento tras éxito duplicó")
	}
}

func TestRestartPendingRichRowsBecomeFailedAndRetry(t *testing.T) {
	dir := t.TempDir()
	c1, err := Open(dir, func(string, any) {})
	if err != nil {
		t.Fatal(err)
	}
	if cli := c1.currentWA(); cli != nil {
		ownID := types.NewADJID("51900000000", 0, 1)
		cli.Store.ID = &ownID
		cli.Store.Account = &waAdv.ADVSignedDeviceIdentity{Details: []byte{1}, AccountSignature: make([]byte, 64), AccountSignatureKey: make([]byte, 32), DeviceSignature: make([]byte, 64)}
		if err := c1.container.PutDevice(context.Background(), cli.Store); err != nil {
			t.Fatal(err)
		}
	}
	dest := destJID()
	own := types.NewJID("999", types.DefaultUserServer)
	ctx := context.Background()
	ids := []string{
		"11111111-1111-4111-8111-111111111111",
		"22222222-2222-4222-8222-222222222222",
		"33333333-3333-4333-8333-333333333333",
		"44444444-4444-4444-8444-444444444444",
	}
	str := func(s string) *string { return &s }
	boolPtr := func(b bool) *bool { return &b }
	lat, lng := 19.4326, -99.1332
	stickerPath := stickerFile(t)
	sticker, err := c1.importSticker(stickerPath)
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		cmd  string
		args protocol.SendArgs
	}{
		{"send_poll", protocol.SendArgs{ClientID: &ids[0], Question: str("¿Qué?"), Options: []string{"A", "B"}, Multiple: boolPtr(false)}},
		{"send_location", protocol.SendArgs{ClientID: &ids[1], Latitude: &lat, Longitude: &lng}},
		{"send_contacts", protocol.SendArgs{ClientID: &ids[2], JIDs: []string{"5215512345678@s.whatsapp.net"}}},
		{"send_sticker", protocol.SendArgs{ClientID: &ids[3], StickerID: &sticker.ID}},
	}
	var pollSecret []byte
	wantKinds := []string{"poll", "location", "contact", "sticker"}
	for i, tc := range cases {
		row, _, err := c1.prepareRichRow(ctx, tc.cmd, dest, tc.args, own)
		if err != nil {
			t.Fatalf("%s: %v", tc.cmd, err)
		}
		if tc.cmd == "send_poll" {
			body := &waE2E.Message{}
			if err := proto.Unmarshal(row.RetryPayload, body); err != nil {
				t.Fatal(err)
			}
			pollSecret = body.GetMessageContextInfo().GetMessageSecret()
		}
		if err := c1.chats.PutMessage(row); err != nil {
			t.Fatal(err)
		}
		c1.chats.AdoptLast(row, c1.emitRow)
		loaded, err := c1.chats.GetMessage(dest.String(), mediaMessageID(*tc.args.ClientID))
		if err != nil || loaded.Kind != wantKinds[i] || loaded.Status == nil || *loaded.Status != "pending" || len(loaded.RetryPayload) == 0 {
			t.Fatalf("fila %d preparada: %+v %v", i, loaded, err)
		}
	}
	c1.Close()
	c2, err := Open(dir, func(string, any) {})
	if err != nil {
		t.Fatal(err)
	}
	defer c2.Close()
	chat, err := c2.chats.Get(dest.String())
	if err != nil || chat.Last == nil || chat.Last.Status == nil || *chat.Last.Status != "failed" {
		t.Fatalf("último del chat tras arrancar: %+v %v", chat.Last, err)
	}
	for i, cid := range ids {
		row, err := c2.chats.FindClient(cid)
		if err != nil || row.ID != mediaMessageID(cid) || row.Kind != wantKinds[i] || row.Status == nil || *row.Status != "failed" || len(row.RetryPayload) == 0 {
			t.Fatalf("fila %d tras arrancar: %+v %v", i, row, err)
		}
	}
	f := &richFake{}
	for _, cid := range ids {
		if _, err := c2.retryOutgoing(ctx, dest, cid, f.net()); err != nil {
			t.Fatalf("reintentar %s: %v", cid, err)
		}
		row, err := c2.chats.FindClient(cid)
		if err != nil || row.Status == nil || *row.Status != "sent" {
			t.Fatalf("fila %s tras reintentar: %+v %v", cid, row, err)
		}
	}
	if len(f.sent) != 4 || len(f.ids) != 4 {
		t.Fatalf("envíos tras reinicio: %d %v", len(f.sent), f.ids)
	}
	seen := map[string]bool{}
	for _, id := range f.ids {
		seen[id] = true
	}
	for _, cid := range ids {
		if !seen[mediaMessageID(cid)] {
			t.Fatalf("falta id %s: %v", cid, f.ids)
		}
	}
	for _, sent := range f.sent {
		if secret := sent.GetMessageContextInfo().GetMessageSecret(); len(secret) > 0 && !bytes.Equal(secret, pollSecret) {
			t.Fatal("la encuesta cambió de secreto tras reiniciar")
		}
	}
	page, err := c2.chats.ListMessages(dest.String(), 10, nil)
	if err != nil || len(page.Messages) != 4 {
		t.Fatalf("filas tras reintentar: %d %v", len(page.Messages), err)
	}
}
