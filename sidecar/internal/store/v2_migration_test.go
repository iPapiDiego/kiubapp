package store

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/securedb"
)

// base161 recrea una base 1.6.1 con datos inventados a partir de su volcado SQL.
func base161(t *testing.T) string {
	t.Helper()
	dump, err := os.ReadFile(filepath.Join("testdata", "v2_base_161.sql"))
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	master := TestKey()
	db, err := securedb.Open(filepath.Join(dir, "chats.db"), master.Derive("chats.db"), securedb.Options{WAL: true, MaxConns: 1})
	if err != nil {
		t.Fatal(err)
	}
	for _, statement := range strings.Split(string(dump), "\n--#\n") {
		if _, err = db.Exec(statement); err != nil {
			t.Fatalf("volcado: %v: %s", err, statement)
		}
	}
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestV2C10Base161SeAbreYConservaSusDatos(t *testing.T) {
	dir := base161(t)
	chat := "123@s.whatsapp.net"
	// Dos aperturas: la primera puede migrar y la segunda no debe cambiar nada.
	// La reparación única deja en 0 los no leídos anteriores al último mensaje propio.
	for round := 1; round <= 2; round++ {
		s, err := Open(dir)
		if err != nil {
			t.Fatalf("apertura %d: %v", round, err)
		}
		c, err := s.Get(chat)
		if err != nil || c.Name != "Persona Inventada" || c.Unread != 0 || !c.Pinned || c.Last == nil || c.Last.ID != "m2" || c.Last.Preview != "respuesta inventada" {
			t.Fatalf("apertura %d: chat = %+v %v", round, c, err)
		}
		m, err := s.GetMessage(chat, "m1")
		if err != nil || m.Text == nil || *m.Text != "hola inventada" || !m.Starred || !m.Edited || len(m.Reactions) != 1 {
			t.Fatalf("apertura %d: mensaje = %+v %v", round, m, err)
		}
		own, err := s.GetMessage(chat, "m2")
		if err != nil || !own.FromMe || own.Status == nil || *own.Status != "read" {
			t.Fatalf("apertura %d: propio = %+v %v", round, own, err)
		}
		page, err := s.ListMessages(chat, 50, nil)
		if err != nil || len(page.Messages) != 2 {
			t.Fatalf("apertura %d: lista = %+v %v", round, page, err)
		}
		if pinned, err := s.Pinned(chat, time.Now()); err != nil || pinned == nil || pinned.ID != "m1" {
			t.Fatalf("apertura %d: fijado = %+v %v", round, pinned, err)
		}
		if _, err = s.Media(chat, "m1"); err != nil {
			t.Fatalf("apertura %d: multimedia: %v", round, err)
		}
		if got, err := s.Receipts(chat, "m2"); err != nil || len(got) != 1 {
			t.Fatalf("apertura %d: recibos = %+v %v", round, got, err)
		}
		if !s.DeletedForMe(chat, "borrado") {
			t.Fatalf("apertura %d: se perdió lo eliminado para mí", round)
		}
		if err = s.Close(); err != nil {
			t.Fatal(err)
		}
	}
}
