package store

import (
	"context"
	"errors"
	"fmt"
	"testing"
)

func stickerPendingCount(t *testing.T, s *Store, chat, id string) int {
	t.Helper()
	var n int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM sticker_pending WHERE chat_jid=? AND message_id=?`, chat, id).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestStickerPendingTableFollowsMessageLifecycle(t *testing.T) {
	s, err := OpenWithKey(t.TempDir(), TestKey())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	chat, lid := "222@s.whatsapp.net", "333@lid"
	own := "999@s.whatsapp.net"
	pending, failed := "pending", "failed"
	dataPending, dataFailed, dataLid := []byte("pending-life"), []byte("failed-life"), []byte("lid-life")
	idPending, idFailed, idLid := StickerID(dataPending), StickerID(dataFailed), StickerID(dataLid)
	mPending := Message{ID: "P1", ChatJID: chat, SenderJID: own, FromMe: true, Kind: "sticker", Timestamp: 1, Status: &pending, RetryPayload: stickerStubPayload(t, idPending)}
	mFailed := Message{ID: "F1", ChatJID: chat, SenderJID: own, FromMe: true, Kind: "sticker", Timestamp: 2, Status: &failed, RetryPayload: stickerStubPayload(t, idFailed)}
	mText := Message{ID: "T1", ChatJID: chat, SenderJID: own, FromMe: true, Kind: "text", Timestamp: 3, Status: &pending}
	for _, m := range []Message{mPending, mFailed, mText} {
		if err = s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	if stickerPendingCount(t, s, chat, "P1") != 1 || stickerPendingCount(t, s, chat, "F1") != 1 || stickerPendingCount(t, s, chat, "T1") != 0 {
		t.Fatal("la lista de pendientes no refleja los stickers pendientes o fallidos")
	}
	// Un upsert (eco que cambia el mensaje) también actualiza la lista.
	upsertID := StickerID([]byte("upsert-sticker"))
	if err = s.PutMessage(Message{ID: "T1", ChatJID: chat, SenderJID: own, FromMe: true, Kind: "sticker", Timestamp: 3, Status: &pending, RetryPayload: stickerStubPayload(t, upsertID)}); err != nil {
		t.Fatal(err)
	}
	if stickerPendingCount(t, s, chat, "T1") != 1 {
		t.Fatal("el upsert a sticker pendiente no quedó protegido")
	}
	if _, err = s.UpdateMessageStatus(chat, "T1", "sent"); err != nil {
		t.Fatal(err)
	}
	if stickerPendingCount(t, s, chat, "T1") != 0 {
		t.Fatal("el upsert enviado siguió protegido")
	}
	// Un eco de un mensaje enviado deja de protegerlo al instante.
	if _, err = s.UpdateMessageStatus(chat, "P1", "sent"); err != nil {
		t.Fatal(err)
	}
	if stickerPendingCount(t, s, chat, "P1") != 0 {
		t.Fatal("P1 sigue en pendientes tras enviarse")
	}
	// Un fallido que se reintenta sigue protegido; al borrarlo deja de estarlo.
	if _, _, err = s.BeginTextRetry(chat, "F1"); err != nil {
		t.Fatal(err)
	}
	if stickerPendingCount(t, s, chat, "F1") != 1 {
		t.Fatal("F1 perdió la protección al reintentar")
	}
	client := "a4d278af-4338-4c13-9861-8902f7d0f40e"
	mFailed.ClientID = client
	if err = s.PutMessage(mFailed); err != nil {
		t.Fatal(err)
	}
	if _, removed, err := s.DeleteFailed(chat, client); err != nil || !removed {
		t.Fatalf("DeleteFailed: %v %v", removed, err)
	}
	if stickerPendingCount(t, s, chat, "F1") != 0 {
		t.Fatal("F1 sigue en pendientes tras DeleteFailed")
	}
	// Un LID se mueve con su chat y conserva la protección.
	if _, err = s.Update(lid, func(c *Chat) { c.Name = "LID" }); err != nil {
		t.Fatal(err)
	}
	mLid := Message{ID: "L1", ChatJID: lid, SenderJID: own, FromMe: true, Kind: "sticker", Timestamp: 4, Status: &pending, RetryPayload: stickerStubPayload(t, idLid)}
	if err = s.PutMessage(mLid); err != nil {
		t.Fatal(err)
	}
	if _, err = s.MergeChat(lid, chat); err != nil {
		t.Fatal(err)
	}
	if stickerPendingCount(t, s, lid, "L1") != 0 || stickerPendingCount(t, s, chat, "L1") != 1 {
		t.Fatal("MergeChat no trasladó la protección LID a PN")
	}
	// El historial también mantiene la lista mediante los disparadores.
	histPendingID := StickerID([]byte("hist-pending"))
	hist := Message{ID: "H1", ChatJID: chat, SenderJID: own, Kind: "sticker", Timestamp: 5, Status: &pending, RetryPayload: stickerStubPayload(t, histPendingID)}
	if _, err = s.PutHistoryBatch([]HistoryItem{{Message: hist}}); err != nil {
		t.Fatal(err)
	}
	if stickerPendingCount(t, s, chat, "H1") != 1 {
		t.Fatal("PutHistoryBatch no anotó el sticker pendiente")
	}
	// Escrituras SQL directas también pasan por los disparadores.
	if _, err = s.db.Exec(`UPDATE messages SET data=json_set(data,'$.status','failed') WHERE chat_jid=? AND id='P1'`, chat); err != nil {
		t.Fatal(err)
	}
	if stickerPendingCount(t, s, chat, "P1") != 1 {
		t.Fatal("UPDATE directo a failed no protegió")
	}
	if _, err = s.db.Exec(`UPDATE messages SET data=json_set(data,'$.status','read') WHERE chat_jid=? AND id='P1'`, chat); err != nil {
		t.Fatal(err)
	}
	if stickerPendingCount(t, s, chat, "P1") != 0 {
		t.Fatal("UPDATE directo a read dejó protección")
	}
	if _, _, err = s.DeleteForMe(chat, "H1"); err != nil {
		t.Fatal(err)
	}
	if stickerPendingCount(t, s, chat, "H1") != 0 {
		t.Fatal("DeleteForMe dejó la protección")
	}
	// Otro fallido sigue protegido mientras duren sus envíos.
	if err = s.PutMessage(Message{ID: "F2", ChatJID: chat, SenderJID: own, FromMe: true, Kind: "sticker", Timestamp: 6, Status: &failed, RetryPayload: stickerStubPayload(t, idFailed)}); err != nil {
		t.Fatal(err)
	}
	for _, data := range [][]byte{dataFailed, dataLid, dataPending} {
		if _, err = s.PutSticker(data, 64, 64, false, false, 0); err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < 60; i++ {
		if _, err = s.PutSticker([]byte(fmt.Sprintf("reciente-vivo-%03d", i)), 64, 64, false, false, int64(100+i)); err != nil {
			t.Fatal(err)
		}
	}
	for name, id := range map[string]string{"fallido": idFailed, "LID movido": idLid} {
		if _, _, err = s.GetSticker(id); err != nil {
			t.Fatalf("%s borrado: %v", name, err)
		}
	}
	if _, _, err = s.GetSticker(idPending); !errors.Is(err, ErrStickerNotFound) {
		t.Fatalf("el pendiente ya enviado no se podó: %v", err)
	}
}

func TestStickerPendingBackfillOnUpgradeAndClear(t *testing.T) {
	dir := t.TempDir()
	s, err := OpenWithKey(dir, TestKey())
	if err != nil {
		t.Fatal(err)
	}
	chat, own := "444@s.whatsapp.net", "999@s.whatsapp.net"
	pending := "pending"
	data := []byte("old-pending")
	id := StickerID(data)
	if err = s.PutMessage(Message{ID: "OLD1", ChatJID: chat, SenderJID: own, FromMe: true, Kind: "sticker", Timestamp: 1, Status: &pending, RetryPayload: stickerStubPayload(t, id)}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.PutSticker(data, 64, 64, false, false, 0); err != nil {
		t.Fatal(err)
	}
	// Simula una base anterior al cambio: sin tabla, disparadores ni marca.
	for _, q := range []string{
		`DROP TRIGGER IF EXISTS sticker_pending_insert`,
		`DROP TRIGGER IF EXISTS sticker_pending_update`,
		`DROP TRIGGER IF EXISTS sticker_pending_delete`,
		`DROP TABLE IF EXISTS sticker_pending`,
		`DELETE FROM app_metadata WHERE key='sticker_pending_ready'`,
	} {
		if _, err = s.db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = OpenWithKey(dir, TestKey())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	if stickerPendingCount(t, s, chat, "OLD1") != 1 {
		t.Fatal("la migración no rellenó el envío pendiente antiguo")
	}
	for i := 0; i < 60; i++ {
		if _, err = s.PutSticker([]byte(fmt.Sprintf("reciente-migrado-%03d", i)), 64, 64, false, false, int64(100+i)); err != nil {
			t.Fatal(err)
		}
	}
	if _, _, err = s.GetSticker(id); err != nil {
		t.Fatalf("sticker pendiente antiguo borrado: %v", err)
	}
	if err = s.ClearContext(context.Background()); err != nil {
		t.Fatal(err)
	}
	var n int
	if err = s.db.QueryRow(`SELECT COUNT(*) FROM sticker_pending`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("sticker_pending tras ClearContext: %d %v", n, err)
	}
	if _, _, err = s.GetSticker(id); !errors.Is(err, ErrStickerNotFound) {
		t.Fatalf("sticker tras ClearContext: %v", err)
	}
}
