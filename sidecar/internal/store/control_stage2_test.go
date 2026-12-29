package store

import (
	"testing"
	"time"
)

func TestStage2MarcaDeLecturaPorIdSobreviveYSeFusiona(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	lid, pn := "70001@lid", "111@s.whatsapp.net"
	const ts = int64(100)
	add := func(chat, id string) {
		t.Helper()
		m := Message{ID: id, ChatJID: chat, SenderJID: pn, Kind: "text", Timestamp: ts}
		if err := s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
		if _, err := s.UpdateIncoming(chat, m, true, func(*Chat) {}); err != nil {
			t.Fatal(err)
		}
	}
	add(pn, "b")
	add(lid, "z")
	add(lid, "a")
	if _, changed, err := s.AdvanceReadIDs(lid, []string{"z"}); err != nil || !changed {
		t.Fatalf("marca LID: %v %v", changed, err)
	}
	if c, err := s.Get(lid); err != nil || c.Unread != 1 {
		t.Fatalf("LID = %+v, %v", c, err)
	}
	if _, changed, err := s.AdvanceReadIDs(pn, []string{"b"}); err != nil || !changed {
		t.Fatalf("marca número: %v %v", changed, err)
	}
	if moved, err := s.MergeChat(lid, pn); err != nil || !moved {
		t.Fatalf("fusión: %v %v", moved, err)
	}
	if c, err := s.Get(pn); err != nil || c.Unread != 1 {
		t.Fatalf("tras fusionar = %+v, %v", c, err)
	}
	if n, ok, err := s.UnreadAfterCursor(pn); err != nil || !ok || n != 1 {
		t.Fatalf("pendientes tras fusionar = %d, %v, %v", n, ok, err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, changed, err := s.AdvanceReadIDs(pn, []string{"z"}); err != nil || changed {
		t.Fatalf("repetir z tras reiniciar: %v %v", changed, err)
	}
	if c, err := s.Get(pn); err != nil || c.Unread != 1 {
		t.Fatalf("tras reiniciar y repetir z = %+v, %v", c, err)
	}
	if _, changed, err := s.AdvanceReadIDs(pn, []string{"a"}); err != nil || !changed {
		t.Fatalf("leer a: %v %v", changed, err)
	}
	if c, err := s.Get(pn); err != nil || c.Unread != 0 {
		t.Fatalf("tras leer a = %+v, %v", c, err)
	}
	m := Message{ID: "0", ChatJID: pn, SenderJID: pn, Kind: "text", Timestamp: ts}
	if err := s.PutMessage(m); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateIncoming(pn, m, true, func(*Chat) {}); err != nil {
		t.Fatal(err)
	}
	if c, err := s.Get(pn); err != nil || c.Unread != 1 {
		t.Fatalf("mismo segundo guardado después = %+v, %v", c, err)
	}
}

func TestStage2ReciboDelUltimoBajaElUnoManual(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat := "222@s.whatsapp.net"
	m := Message{ID: "m3", ChatJID: chat, SenderJID: chat, Kind: "text", Timestamp: 30}
	if err := s.PutMessage(m); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateIncoming(chat, m, true, func(*Chat) {}); err != nil {
		t.Fatal(err)
	}
	if _, changed, err := s.AdvanceReadIDs(chat, []string{"m3"}); err != nil || !changed {
		t.Fatalf("lectura inicial: %v %v", changed, err)
	}
	if _, err := s.Update(chat, func(c *Chat) { c.Unread = 1 }); err != nil {
		t.Fatal(err)
	}
	if _, changed, err := s.AdvanceReadIDs(chat, []string{"m3"}); err != nil || !changed {
		t.Fatalf("recibo repetido: %v %v", changed, err)
	}
	if c, err := s.Get(chat); err != nil || c.Unread != 0 {
		t.Fatalf("unread = %d, %v", c.Unread, err)
	}
	if _, changed, err := s.AdvanceReadIDs(chat, []string{"m3"}); err != nil || changed {
		t.Fatalf("recibo ya aplicado cambió: %v %v", changed, err)
	}
}

func TestStage2BusquedaGaleriaYFijadoExcluyenAvisosYEspera(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat := "222@s.whatsapp.net"
	systemText := "Ana añadió a Luis"
	waitingText := "texto interno de espera"
	normalText := "hola normal"
	messages := []Message{
		{ID: "sys-1", ChatJID: chat, Kind: "system", Text: &systemText, Starred: true, Timestamp: 10},
		{ID: "w1", ChatJID: chat, Kind: "waiting", Text: &waitingText, Starred: true, Timestamp: 20},
		{ID: "n1", ChatJID: chat, Kind: "text", Text: &normalText, Starred: true, Timestamp: 30},
	}
	for _, m := range messages {
		if err := s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	for _, query := range []string{"Ana", "interno", "hola"} {
		page, err := s.SearchMessages(chat, query, 10, nil)
		if err != nil {
			t.Fatal(err)
		}
		if query == "hola" {
			if len(page.Results) != 1 || page.Results[0].ID != "n1" {
				t.Fatalf("búsqueda normal = %+v", page.Results)
			}
			continue
		}
		if len(page.Results) != 0 {
			t.Fatalf("búsqueda %q encontró avisos: %+v", query, page.Results)
		}
	}
	kinds := []string{"system", "waiting", "text"}
	page, err := s.Gallery(kinds, &chat, false, 10, nil)
	if err != nil || len(page.Items) != 1 || page.Items[0].Message.ID != "n1" {
		t.Fatalf("galería = %+v, %v", page.Items, err)
	}
	page, err = s.Gallery(nil, &chat, true, 10, nil)
	if err != nil || len(page.Items) != 1 || page.Items[0].Message.ID != "n1" {
		t.Fatalf("destacados = %+v, %v", page.Items, err)
	}
	for _, id := range []string{"sys-1", "w1"} {
		if pinned, _, err := s.SetPinned(chat, id, 0, time.Now()); err != nil || pinned != nil {
			t.Fatalf("se fijó %s: %+v %v", id, pinned, err)
		}
	}
	if pinned, err := s.Pinned(chat, time.Now()); err != nil || pinned != nil {
		t.Fatalf("quedó fijado: %+v %v", pinned, err)
	}
}
