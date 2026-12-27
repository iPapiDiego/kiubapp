package store

import (
	"encoding/hex"
	"errors"
	"fmt"
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
)

func stickerStubPayload(t *testing.T, id string) []byte {
	t.Helper()
	raw, err := hex.DecodeString(id)
	if err != nil || len(raw) != 32 {
		t.Fatalf("id inválido: %s", id)
	}
	b, err := proto.Marshal(&waE2E.Message{StickerMessage: &waE2E.StickerMessage{FileSHA256: raw}})
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestStickerLibraryPrunesUnsavedBeyondRecent(t *testing.T) {
	s, err := OpenWithKey(t.TempDir(), TestKey())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	ids := make([]string, 0, 120)
	for i := 0; i < 120; i++ {
		st, err := s.PutSticker([]byte(fmt.Sprintf("unsaved-%03d", i)), 64, 64, false, false, int64(i+1))
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, st.ID)
	}
	var count int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM sticker_library`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != MaxRecentStickers {
		t.Fatalf("la biblioteca guardó %d filas sin guardar; quería %d", count, MaxRecentStickers)
	}
	saved, recent, err := s.ListStickers()
	if err != nil {
		t.Fatal(err)
	}
	if len(saved) != 0 || len(recent) != MaxRecentStickers {
		t.Fatalf("listas: guardados=%d recientes=%d", len(saved), len(recent))
	}
	if recent[0].ID != ids[119] || recent[len(recent)-1].ID != ids[80] {
		t.Fatalf("recientes inesperados: %s ... %s", recent[0].ID, recent[len(recent)-1].ID)
	}
	for i := 0; i < 80; i++ {
		if _, _, err := s.GetSticker(ids[i]); !errors.Is(err, ErrStickerNotFound) {
			t.Fatalf("sticker viejo %d sigue en la biblioteca: %v", i, err)
		}
	}
	for i := 80; i < 120; i++ {
		if _, _, err := s.GetSticker(ids[i]); err != nil {
			t.Fatalf("sticker reciente %d borrado: %v", i, err)
		}
	}
}

func TestStickerLibraryKeepsSavedAndPendingOrFailedSends(t *testing.T) {
	s, err := OpenWithKey(t.TempDir(), TestKey())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	chat, own := "222@s.whatsapp.net", "999@s.whatsapp.net"
	pending, failed := "pending", "failed"
	dataPending, dataFailed, dataSaved := []byte("pending-sticker"), []byte("failed-sticker"), []byte("saved-sticker")
	idPending, idFailed := StickerID(dataPending), StickerID(dataFailed)
	for _, m := range []Message{
		{ID: "P1", ChatJID: chat, SenderJID: own, FromMe: true, Kind: "sticker", Timestamp: 1, Status: &pending, RetryPayload: stickerStubPayload(t, idPending)},
		{ID: "F1", ChatJID: chat, SenderJID: own, FromMe: true, Kind: "sticker", Timestamp: 2, Status: &failed, RetryPayload: stickerStubPayload(t, idFailed)},
	} {
		if err := s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	if st, err := s.PutSticker(dataPending, 64, 64, false, false, 0); err != nil || st.ID != idPending {
		t.Fatalf("pendiente: %+v %v", st, err)
	}
	if st, err := s.PutSticker(dataFailed, 64, 64, false, false, 0); err != nil || st.ID != idFailed {
		t.Fatalf("fallido: %+v %v", st, err)
	}
	if st, err := s.PutSticker(dataSaved, 64, 64, false, true, 0); err != nil || !st.Saved {
		t.Fatalf("guardado: %+v %v", st, err)
	}
	for i := 0; i < 60; i++ {
		if _, err := s.PutSticker([]byte(fmt.Sprintf("reciente-%03d", i)), 64, 64, false, false, int64(1000+i)); err != nil {
			t.Fatal(err)
		}
	}
	for name, id := range map[string]string{"pendiente": idPending, "fallido": idFailed, "guardado": StickerID(dataSaved)} {
		if _, _, err := s.GetSticker(id); err != nil {
			t.Fatalf("%s borrado por la poda: %v", name, err)
		}
	}
	var count int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM sticker_library`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != MaxRecentStickers+3 {
		t.Fatalf("filas tras poda: %d", count)
	}
	// Al dejar de estar pendiente ya no se protege; el fallido sí sigue.
	if _, err := s.UpdateMessageStatus(chat, "P1", "sent"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PutSticker([]byte("reciente-extra"), 64, 64, false, false, 5000); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.GetSticker(idPending); !errors.Is(err, ErrStickerNotFound) {
		t.Fatalf("el pendiente ya enviado no se podó: %v", err)
	}
	if _, _, err := s.GetSticker(idFailed); err != nil {
		t.Fatalf("el fallido se borró: %v", err)
	}
}

func TestOpenPrunesPreviouslyAccumulatedStickers(t *testing.T) {
	dir := t.TempDir()
	s, err := OpenWithKey(dir, TestKey())
	if err != nil {
		t.Fatal(err)
	}
	chat := "222@s.whatsapp.net"
	protectedData, savedData := []byte("protected-open"), []byte("saved-open")
	protectedID := StickerID(protectedData)
	pending := "pending"
	if err := s.PutMessage(Message{ID: "P1", ChatJID: chat, SenderJID: "999@s.whatsapp.net", FromMe: true, Kind: "sticker", Timestamp: 1, Status: &pending, RetryPayload: stickerStubPayload(t, protectedID)}); err != nil {
		t.Fatal(err)
	}
	rows := []struct {
		id     string
		data   []byte
		saved  bool
		usedAt int64
	}{
		{protectedID, protectedData, false, 0},
		{StickerID(savedData), savedData, true, 0},
	}
	for i := 0; i < 90; i++ {
		data := []byte(fmt.Sprintf("acumulado-%03d", i))
		rows = append(rows, struct {
			id     string
			data   []byte
			saved  bool
			usedAt int64
		}{StickerID(data), data, false, int64(i + 1)})
	}
	for _, r := range rows {
		if _, err := s.db.Exec(`INSERT INTO sticker_library(id,data,width,height,animated,saved,used_at) VALUES(?,?,?,?,?,?,?)`,
			r.id, r.data, 64, 64, 0, boolInt(r.saved), r.usedAt); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = OpenWithKey(dir, TestKey())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	var count int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM sticker_library`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != MaxRecentStickers+2 {
		t.Fatalf("al abrir quedaron %d filas; quería %d", count, MaxRecentStickers+2)
	}
	if _, _, err := s.GetSticker(protectedID); err != nil {
		t.Fatalf("sticker de envío pendiente borrado al abrir: %v", err)
	}
	if _, _, err := s.GetSticker(StickerID(savedData)); err != nil {
		t.Fatalf("sticker guardado borrado al abrir: %v", err)
	}
	old := StickerID([]byte("acumulado-000"))
	if _, _, err := s.GetSticker(old); !errors.Is(err, ErrStickerNotFound) {
		t.Fatalf("acumulado viejo sigue al abrir: %v", err)
	}
	newest := StickerID([]byte("acumulado-089"))
	if _, _, err := s.GetSticker(newest); err != nil {
		t.Fatalf("reciente borrado al abrir: %v", err)
	}
}
