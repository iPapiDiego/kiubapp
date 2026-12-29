package store

import (
	"fmt"
	"testing"
	"time"
)

func putWaitingForTest(t *testing.T, s *Store, chat, id string, ts int64, unread int) {
	t.Helper()
	m := Message{ID: id, ChatJID: chat, SenderJID: chat, Kind: "waiting", Timestamp: ts}
	if err := s.PutMessage(m); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Update(chat, func(c *Chat) {
		c.Unread = unread
		c.Last = &Last{ID: id, Timestamp: ts, Preview: "Esperando el mensaje"}
	}); err != nil {
		t.Fatal(err)
	}
}

func TestFix1DPendingReceiptsSeLimpianYSeFusionan(t *testing.T) {
	open := func(t *testing.T) *Store {
		t.Helper()
		s, err := Open(t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = s.Close() })
		return s
	}
	chat := "222@s.whatsapp.net"
	t.Run("vaciar", func(t *testing.T) {
		s := open(t)
		putWaitingForTest(t, s, chat, "w1", 100, 1)
		if err := s.RecordPendingReceipts(chat, []string{"w1"}); err != nil {
			t.Fatal(err)
		}
		if _, _, err := s.ClearChat(chat, 150); err != nil {
			t.Fatal(err)
		}
		if ids, _ := s.PendingReceipts(chat); len(ids) != 0 {
			t.Fatalf("quedaron recibos pendientes: %v", ids)
		}
	})
	t.Run("eliminar chat", func(t *testing.T) {
		s := open(t)
		putWaitingForTest(t, s, chat, "w1", 100, 1)
		if err := s.RecordPendingReceipts(chat, []string{"w1"}); err != nil {
			t.Fatal(err)
		}
		if err := s.Delete(chat); err != nil {
			t.Fatal(err)
		}
		if ids, _ := s.PendingReceipts(chat); len(ids) != 0 {
			t.Fatalf("quedaron recibos pendientes: %v", ids)
		}
	})
	t.Run("eliminar para mí", func(t *testing.T) {
		s := open(t)
		putWaitingForTest(t, s, chat, "w1", 100, 1)
		if err := s.RecordPendingReceipts(chat, []string{"w1"}); err != nil {
			t.Fatal(err)
		}
		if _, _, err := s.DeleteForMe(chat, "w1"); err != nil {
			t.Fatal(err)
		}
		if ids, _ := s.PendingReceipts(chat); len(ids) != 0 {
			t.Fatalf("quedaron recibos pendientes: %v", ids)
		}
	})
	t.Run("quitar espera", func(t *testing.T) {
		s := open(t)
		putWaitingForTest(t, s, chat, "w1", 100, 1)
		if err := s.RecordPendingReceipts(chat, []string{"w1"}); err != nil {
			t.Fatal(err)
		}
		if _, removed, err := s.RemoveWaiting(chat, "w1"); err != nil || !removed {
			t.Fatalf("quitar espera: %v %v", removed, err)
		}
		if ids, _ := s.PendingReceipts(chat); len(ids) != 0 {
			t.Fatalf("quedaron recibos pendientes: %v", ids)
		}
	})
	t.Run("cerrar sesión", func(t *testing.T) {
		s := open(t)
		if err := s.RecordPendingReceipts(chat, []string{"w1"}); err != nil {
			t.Fatal(err)
		}
		if err := s.Clear(); err != nil {
			t.Fatal(err)
		}
		if ids, _ := s.PendingReceipts(chat); len(ids) != 0 {
			t.Fatalf("quedaron recibos pendientes: %v", ids)
		}
	})
	t.Run("fusión LID a número", func(t *testing.T) {
		s := open(t)
		lid, pn := "70001@lid", "111@s.whatsapp.net"
		putWaitingForTest(t, s, lid, "w1", 100, 1)
		if err := s.RecordPendingReceipts(lid, []string{"w1"}); err != nil {
			t.Fatal(err)
		}
		if moved, err := s.MergeChat(lid, pn); err != nil || !moved {
			t.Fatalf("fusión: %v %v", moved, err)
		}
		if ids, _ := s.PendingReceipts(pn); len(ids) != 1 || ids[0] != "w1" {
			t.Fatalf("recibos tras fusionar = %v", ids)
		}
		if ids, _ := s.PendingReceipts(lid); len(ids) != 0 {
			t.Fatalf("quedaron recibos en LID: %v", ids)
		}
	})
}

func TestFix1DRealTrasEsperaApuntadaCuentaAunqueLaMarcaHayaPasado(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat := "222@s.whatsapp.net"
	putWaitingForTest(t, s, chat, "w1", 100, 0)
	if err := s.RecordPendingReceipts(chat, []string{"w1"}); err != nil {
		t.Fatal(err)
	}
	// Otra lectura más nueva pasa la marca de hora sin incluir el id de la espera.
	later := Message{ID: "m200", ChatJID: chat, SenderJID: chat, Kind: "text", Timestamp: 200}
	if err := s.PutMessage(later); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.AdvanceReadIDs(chat, []string{"m200"}); err != nil {
		t.Fatal(err)
	}
	real := Message{ID: "w1", ChatJID: chat, SenderJID: chat, Kind: "text", Timestamp: 100}
	if err := s.PutMessage(real); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateIncomingState(chat, real, false, true, func(*Chat) {}); err != nil {
		t.Fatal(err)
	}
	if c, _ := s.Get(chat); c.Unread != 1 {
		t.Fatalf("unread = %d, se esperaba 1", c.Unread)
	}
	if ids, _ := s.PendingReceipts(chat); len(ids) != 1 || ids[0] != "w1" {
		t.Fatalf("el recibo pendiente debía seguir: %v", ids)
	}
	// Sin recibo pendiente, la marca cubre la espera y la sustitución no cuenta.
	s2, _ := Open(t.TempDir())
	defer s2.Close()
	putWaitingForTest(t, s2, chat, "w2", 100, 0)
	if err := s2.PutMessage(later); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s2.AdvanceReadIDs(chat, []string{"m200"}); err != nil {
		t.Fatal(err)
	}
	real2 := Message{ID: "w2", ChatJID: chat, SenderJID: chat, Kind: "text", Timestamp: 100}
	if err := s2.PutMessage(real2); err != nil {
		t.Fatal(err)
	}
	if _, err := s2.UpdateIncomingState(chat, real2, false, true, func(*Chat) {}); err != nil {
		t.Fatal(err)
	}
	if c, _ := s2.Get(chat); c.Unread != 0 {
		t.Fatalf("unread sin recibo pendiente = %d", c.Unread)
	}
}

func TestFix1DTopePendientesPorChatYAutorConAlias(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat := "55-1@g.us"
	lid := "70001@lid"
	number := "51912942303@s.whatsapp.net"
	other := "51999999999@s.whatsapp.net"
	base := time.Now().Unix()
	add := func(i int, actor, alt string) {
		t.Helper()
		c := PendingControl{
			Chat: chat, ID: fmt.Sprintf("e%d", i), Actor: actor, ActorAlt: alt,
			Kind: "edit", EventTime: base*1000 + int64(i), ReceivedAt: base + int64(i),
			Content: Message{Kind: "text", Text: strPtr(fmt.Sprintf("t%d", i))},
		}
		if _, _, err := s.SaveControl(c, nil); err != nil {
			t.Fatal(err)
		}
	}
	// Un control legítimo de otro autor, el más antiguo, no debe caer con la ráfaga.
	add(900, other, "")
	for i := 0; i < 1005; i++ {
		if i%2 == 0 {
			add(i, lid, number)
		} else {
			add(i, number, lid)
		}
	}
	var total, mine, oldest, otherCount int
	if err = s.db.QueryRow(`SELECT COUNT(*) FROM pending_controls WHERE chat_jid=?`, chat).Scan(&total); err != nil {
		t.Fatal(err)
	}
	if err = s.db.QueryRow(`SELECT COUNT(*) FROM pending_controls WHERE chat_jid=? AND actor IN (?,?)`, chat, lid, number).Scan(&mine); err != nil {
		t.Fatal(err)
	}
	if err = s.db.QueryRow(`SELECT COUNT(*) FROM pending_controls WHERE chat_jid=? AND message_id='e0'`, chat).Scan(&oldest); err != nil {
		t.Fatal(err)
	}
	if err = s.db.QueryRow(`SELECT COUNT(*) FROM pending_controls WHERE chat_jid=? AND actor=?`, chat, other).Scan(&otherCount); err != nil {
		t.Fatal(err)
	}
	if mine != 200 || oldest != 0 || otherCount != 1 || total != 201 {
		t.Fatalf("tope: total=%d mine=%d oldest=%d other=%d", total, mine, oldest, otherCount)
	}
}

func strPtr(v string) *string { return &v }
