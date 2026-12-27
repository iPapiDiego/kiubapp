// Contrato para Terra: quitar la línea de build de arriba al implementarlo.
package waclient

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/securedb"
)

func stuckVacuum(t *testing.T) chan struct{} {
	t.Helper()
	started := make(chan struct{}, 8)
	original := securedb.Vacuum
	securedb.Vacuum = func(ctx context.Context, _ *sql.DB) error {
		started <- struct{}{}
		<-ctx.Done()
		return ctx.Err()
	}
	t.Cleanup(func() { securedb.Vacuum = original })
	return started
}

// M2: con los dos VACUUM atascados (session.db y chats.db) el cierre termina bien.
func TestLogoutSucceedsWithStuckVacuums(t *testing.T) {
	stuckVacuum(t)
	c := loggedInClient(t, t.TempDir())
	start := time.Now()
	if err := c.logout(time.Second); err != nil {
		t.Fatal(err)
	}
	if elapsed := time.Since(start); elapsed > 8*time.Second {
		t.Errorf("tardó %s", elapsed)
	}
}

// M2: cerrar el cliente cancela el VACUUM del cierre en curso.
func TestCloseCancelsLogoutVacuum(t *testing.T) {
	started := stuckVacuum(t)
	c := loggedInClient(t, t.TempDir())
	done := make(chan error, 1)
	if err := c.BeginLogout(func(err error) { done <- err }); err != nil {
		t.Fatal(err)
	}
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("el cierre no llegó al VACUUM")
	}
	start := time.Now()
	c.Close()
	if elapsed := time.Since(start); elapsed > 1500*time.Millisecond {
		t.Errorf("Close tardó %s", elapsed)
	}
	if err := <-done; err != nil {
		t.Errorf("cierre = %v", err)
	}
}

// N4: si no caben las dos copias juntas, no se migra ninguna base.
func TestSpaceIsCheckedForBothDatabasesBeforeMigrating(t *testing.T) {
	dir := t.TempDir()
	legacySession(t, dir)
	legacyHistory(t, dir)
	db, err := sql.Open("sqlite3", filepath.Join(dir, "chats.db"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("CREATE TABLE relleno(x BLOB); INSERT INTO relleno VALUES(randomblob(262144))"); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	var sizes []uint64
	for _, name := range []string{"session.db", "chats.db"} {
		info, err := os.Stat(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		sizes = append(sizes, uint64(info.Size()))
	}
	free := max(sizes[0], sizes[1]) + 4096
	if free >= sizes[0]+sizes[1] {
		t.Fatalf("datos de prueba insuficientes: %v", sizes)
	}
	original := securedb.AvailableBytes
	securedb.AvailableBytes = func(string) (uint64, error) { return free, nil }
	t.Cleanup(func() { securedb.AvailableBytes = original })

	before := preflightSnapshot(t, dir)
	var events []any
	c, err := OpenWithKey(dir, filepath.Join(t.TempDir(), "cache"), masterKey(), func(_ string, data any) { events = append(events, data) })
	if c != nil {
		c.Close()
	}
	if !errors.Is(err, securedb.ErrNoSpace) {
		t.Fatalf("error = %v, se esperaba ErrNoSpace", err)
	}
	after := preflightSnapshot(t, dir)
	for name, data := range before {
		if string(after[name]) != string(data) {
			t.Errorf("%s cambió", name)
		}
	}
	if len(after) != len(before) {
		t.Errorf("aparecieron archivos: %d -> %d", len(before), len(after))
	}
	if len(events) != 0 {
		t.Errorf("se anunció una migración que no ocurre: %v", events)
	}
}
