// Contrato para Terra: quitar la línea de build de arriba al implementarlo.
package store

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/securedb"
)

func blockedVacuum(t *testing.T) (started chan struct{}) {
	t.Helper()
	started = make(chan struct{}, 8)
	original := securedb.Vacuum
	securedb.Vacuum = func(ctx context.Context, _ *sql.DB) error {
		started <- struct{}{}
		<-ctx.Done()
		return ctx.Err()
	}
	t.Cleanup(func() { securedb.Vacuum = original })
	return started
}

func filled(t *testing.T) *Store {
	t.Helper()
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	if _, err := s.Update("100@s.whatsapp.net", func(c *Chat) { c.Name = "sintetico" }); err != nil {
		t.Fatal(err)
	}
	return s
}

func assertCleared(t *testing.T, s *Store) {
	t.Helper()
	if _, err := s.Get("100@s.whatsapp.net"); err == nil {
		t.Error("el chat sigue ahí")
	}
	var mode string
	if err := s.db.QueryRow("PRAGMA journal_mode").Scan(&mode); err != nil || mode != "wal" {
		t.Errorf("journal_mode=%q (%v)", mode, err)
	}
	if _, err := s.Update("101@s.whatsapp.net", func(c *Chat) { c.Name = "nuevo" }); err != nil {
		t.Errorf("no se puede escribir después: %v", err)
	}
	if _, err := s.List(Query{Filter: "all", Limit: 10}); err != nil {
		t.Errorf("no se puede leer después: %v", err)
	}
}

// M2: un VACUUM que no termina se abandona a los 3 s y el cierre es correcto.
func TestClearGivesUpOnVacuumAfterThreeSeconds(t *testing.T) {
	if securedb.VacuumLimit != 3*time.Second {
		t.Fatalf("VacuumLimit = %s", securedb.VacuumLimit)
	}
	blockedVacuum(t)
	s := filled(t)
	start := time.Now()
	if err := s.Clear(); err != nil {
		t.Fatalf("Clear: %v", err)
	}
	if elapsed := time.Since(start); elapsed < 2500*time.Millisecond || elapsed > 4500*time.Millisecond {
		t.Errorf("tardó %s", elapsed)
	}
	assertCleared(t, s)
}

// M2: el VACUUM se puede cancelar antes del plazo.
func TestClearContextCancelsVacuum(t *testing.T) {
	started := blockedVacuum(t)
	s := filled(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() { <-started; cancel() }()
	start := time.Now()
	if err := s.ClearContext(ctx); err != nil {
		t.Fatalf("ClearContext: %v", err)
	}
	if elapsed := time.Since(start); elapsed > 1500*time.Millisecond {
		t.Errorf("tardó %s en cancelarse", elapsed)
	}
	assertCleared(t, s)
}

// M2: un VACUUM que falla (disco lleno) no convierte el cierre en error.
func TestClearSucceedsWhenVacuumFails(t *testing.T) {
	original := securedb.Vacuum
	calls := 0
	securedb.Vacuum = func(context.Context, *sql.DB) error { calls++; return errors.New("disco lleno sintetico") }
	t.Cleanup(func() { securedb.Vacuum = original })
	s := filled(t)
	if err := s.Clear(); err != nil {
		t.Fatalf("Clear: %v", err)
	}
	if calls != 1 {
		t.Errorf("Vacuum se llamó %d veces", calls)
	}
	assertCleared(t, s)
}
