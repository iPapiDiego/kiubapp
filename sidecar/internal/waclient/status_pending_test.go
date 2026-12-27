package waclient

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

func TestDeleteOwnStatusSendsRevokeOnlyForOwn(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	own := types.NewJID("999", types.DefaultUserServer)
	now := time.Now()
	if err := c.chats.PutStatus(own.String(), "Tú", store.StatusItem{ID: "S1", Kind: "text", Text: proto.String("hola"), Timestamp: now.Unix(), Viewed: true}, nil, now); err != nil {
		t.Fatal(err)
	}
	other := types.NewJID("888", types.DefaultUserServer)
	if err := c.chats.PutStatus(other.String(), "Otra", store.StatusItem{ID: "S2", Kind: "text", Text: proto.String("ajena"), Timestamp: now.Unix()}, nil, now); err != nil {
		t.Fatal(err)
	}
	calls := 0
	var sentChat types.JID
	var sent *waE2E.Message
	send := func(_ context.Context, chat types.JID, msg *waE2E.Message, _ ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		calls++
		sentChat, sent = chat, proto.Clone(msg).(*waE2E.Message)
		return whatsmeow.SendResponse{}, nil
	}
	if _, err := c.deleteOwnStatus(context.Background(), own, "S1", send); err != nil {
		t.Fatal(err)
	}
	if calls != 1 || sentChat != types.StatusBroadcastJID {
		t.Fatalf("revocación: calls=%d chat=%v", calls, sentChat)
	}
	protoMsg := sent.GetProtocolMessage()
	if protoMsg.GetType() != waE2E.ProtocolMessage_REVOKE || protoMsg.GetKey().GetID() != "S1" || !protoMsg.GetKey().GetFromMe() || protoMsg.GetKey().GetRemoteJID() != types.StatusBroadcastJID.String() {
		t.Fatalf("cuerpo de revocación: %+v", protoMsg)
	}
	if _, _, err := c.chats.Status(own.String(), "S1"); err == nil {
		t.Fatal("el estado propio sigue en la base")
	}
	// El estado de otra persona no se puede borrar como propio.
	calls = 0
	if _, err := c.deleteOwnStatus(context.Background(), own, "S2", send); err == nil || calls != 0 {
		t.Fatalf("borró un estado ajeno: %v calls=%d", err, calls)
	}
	if _, _, err := c.chats.Status(other.String(), "S2"); err != nil {
		t.Fatal("el estado ajeno desapareció")
	}
}

func TestDownloadCachedStickerRecordsRecentAndImportSaved(t *testing.T) {
	c := richClient(t)
	path := stickerFile(t)
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	chat, id := richDest, "STK1"
	media := &store.Media{MIME: "image/webp", Size: uint64(len(data)), Width: 512, Height: 512}
	if err := c.chats.PutMessage(store.Message{ID: id, ChatJID: chat, SenderJID: chat, Kind: "sticker", Timestamp: 1, Media: media}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := c.media.Put(chat, id, "image/webp", bytes.NewReader(data)); err != nil {
		t.Fatal(err)
	}
	args := protocol.MediaArgs{ChatJID: proto.String(chat), MessageID: proto.String(id)}
	if _, err := c.mediaOperation(context.Background(), "media_download", args); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(data)
	wantID := hex.EncodeToString(sum[:])
	saved, recent, err := c.chats.ListStickers()
	if err != nil {
		t.Fatal(err)
	}
	if len(saved) != 0 || len(recent) != 1 || recent[0].ID != wantID || recent[0].Saved || recent[0].Width != 512 {
		t.Fatalf("reciente tras descarga: saved=%+v recent=%+v", saved, recent)
	}
	// Importar el mismo sticker lo añade a guardados sin duplicar el reciente.
	out, err := c.richOperation(context.Background(), "sticker_import", protocol.SendArgs{Path: proto.String(path)})
	if err != nil {
		t.Fatal(err)
	}
	st := out.(map[string]any)["sticker"].(Sticker)
	if st.ID != wantID || !st.Saved || st.Width != 512 || st.Height != 512 {
		t.Fatalf("importado: %+v", st)
	}
	list, err := c.richOperation(context.Background(), "sticker_list", protocol.SendArgs{})
	if err != nil {
		t.Fatal(err)
	}
	lists := list.(map[string]any)
	if len(lists["saved"].([]Sticker)) != 1 || len(lists["recent"].([]Sticker)) != 1 || !lists["saved"].([]Sticker)[0].Saved {
		t.Fatalf("listas: %+v", lists)
	}
	opened, err := c.richOperation(context.Background(), "sticker_open", protocol.SendArgs{StickerID: proto.String(wantID)})
	if err != nil {
		t.Fatal(err)
	}
	open := opened.(map[string]any)
	if open["mime"] != "image/webp" || open["path"].(string) == "" {
		t.Fatalf("sticker_open: %+v", open)
	}
	if _, err := c.richOperation(context.Background(), "sticker_set_saved", protocol.SendArgs{StickerID: proto.String(wantID), Saved: proto.Bool(false)}); err != nil {
		t.Fatal(err)
	}
	saved, recent, _ = c.chats.ListStickers()
	if len(saved) != 0 || len(recent) != 1 {
		t.Fatalf("tras desmarcar: saved=%+v recent=%+v", saved, recent)
	}
	if _, err := c.richOperation(context.Background(), "sticker_import", protocol.SendArgs{Path: proto.String("relativa.webp")}); !errors.Is(err, ErrInvalidArgs) {
		t.Fatalf("ruta relativa: %v", err)
	}
}
