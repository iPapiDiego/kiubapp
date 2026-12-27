package store

import (
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strconv"
	"testing"
	"time"
)

// TestStickerPutOnLargeEncryptedHistory mide PutSticker y la apertura con
// 200.000 mensajes sintéticos; se ejecuta solo con WA_STICKER_PERF=1.
func TestStickerPutOnLargeEncryptedHistory(t *testing.T) {
	if os.Getenv("WA_STICKER_PERF") != "1" {
		t.Skip("set WA_STICKER_PERF=1")
	}
	total := 200000
	if raw := os.Getenv("WA_STICKER_PERF_MESSAGES"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 {
			t.Fatalf("WA_STICKER_PERF_MESSAGES inválido: %q", raw)
		}
		total = n
	}
	iters := 20
	if raw := os.Getenv("WA_STICKER_PERF_ITERS"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 {
			t.Fatalf("WA_STICKER_PERF_ITERS inválido: %q", raw)
		}
		iters = n
	}
	dir := t.TempDir()
	s, err := OpenWithKey(dir, TestKey())
	if err != nil {
		t.Fatal(err)
	}
	chat, own := "2000000@s.whatsapp.net", "999@s.whatsapp.net"
	pending, failed := "pending", "failed"
	pendingData, failedData := []byte("pending-sticker"), []byte("failed-sticker")
	for _, m := range []Message{
		{ID: "P1", ChatJID: chat, SenderJID: own, FromMe: true, Kind: "sticker", Timestamp: 1, Status: &pending, RetryPayload: stickerStubPayload(t, StickerID(pendingData))},
		{ID: "F1", ChatJID: chat, SenderJID: own, FromMe: true, Kind: "sticker", Timestamp: 2, Status: &failed, RetryPayload: stickerStubPayload(t, StickerID(failedData))},
	} {
		if err := s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	for _, data := range [][]byte{pendingData, failedData} {
		if _, err := s.PutSticker(data, 64, 64, false, false, 0); err != nil {
			t.Fatal(err)
		}
	}
	const batch = 1000
	for start := 0; start < total; start += batch {
		end := start + batch
		if end > total {
			end = total
		}
		tx, err := s.db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		stmt, err := tx.Prepare(`INSERT INTO messages(chat_jid,id,timestamp,data) VALUES(?,?,?,?)`)
		if err != nil {
			_ = tx.Rollback()
			t.Fatal(err)
		}
		for i := start; i < end; i++ {
			id := fmt.Sprintf("h%06d", i)
			text := fmt.Sprintf("mensaje sintetico %06d", i)
			raw, err := json.Marshal(Message{
				ID: id, ChatJID: chat, SenderJID: own, Timestamp: int64(i + 10),
				Kind: "text", Text: &text, Reactions: []Reaction{},
			})
			if err != nil {
				_ = stmt.Close()
				_ = tx.Rollback()
				t.Fatal(err)
			}
			if _, err = stmt.Exec(chat, id, int64(i+10), raw); err != nil {
				_ = stmt.Close()
				_ = tx.Rollback()
				t.Fatal(err)
			}
		}
		if err = stmt.Close(); err != nil {
			_ = tx.Rollback()
			t.Fatal(err)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
	}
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

	started := time.Now()
	s, err = OpenWithKey(dir, TestKey())
	openFirst := time.Since(started)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	started = time.Now()
	s, err = OpenWithKey(dir, TestKey())
	openSteady := time.Since(started)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	t.Logf("sticker_perf: mensajes=%d apertura_migracion=%s apertura_estable=%s", total,
		openFirst.Round(time.Millisecond), openSteady.Round(time.Millisecond))

	times := make([]time.Duration, 0, iters)
	for i := 0; i < iters; i++ {
		start := time.Now()
		if _, err := s.PutSticker([]byte(fmt.Sprintf("sticker-perf-%03d", i)), 512, 512, false, false, int64(1000000+i)); err != nil {
			t.Fatal(err)
		}
		times = append(times, time.Since(start))
	}
	sort.Slice(times, func(i, j int) bool { return times[i] < times[j] })
	median := times[len(times)/2]
	t.Logf("sticker_perf: PutSticker n=%d min=%s mediana=%s max=%s", iters,
		times[0].Round(time.Microsecond), median.Round(time.Microsecond), times[len(times)-1].Round(time.Microsecond))
	for name, id := range map[string]string{"pendiente": StickerID(pendingData), "fallido": StickerID(failedData)} {
		if _, _, err := s.GetSticker(id); err != nil {
			t.Fatalf("sticker %s protegido borrado: %v", name, err)
		}
	}
	if median >= 50*time.Millisecond {
		t.Fatalf("PutSticker mediana %s >= 50ms", median)
	}
}
