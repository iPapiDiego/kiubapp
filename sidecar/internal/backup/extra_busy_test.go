package backup_test

import (
	"context"
	"errors"
	"testing"

	"whatsapp-app/sidecar/internal/backup"
	"whatsapp-app/sidecar/internal/securedb"
)

func TestD4BaseOcupadaRechazaSinApartar(t *testing.T) {
	dir, _, current := copied(t)
	mark(t, dir, epochA)
	ask(t, dir)
	lock, err := securedb.Open(basePath(dir), chatsKey(), securedb.Options{MaxConns: 1})
	must(t, err)
	if _, err := lock.Exec("PRAGMA journal_mode=DELETE"); err != nil {
		lock.Close()
		t.Fatal(err)
	}
	if _, err := lock.Exec("BEGIN EXCLUSIVE"); err != nil {
		lock.Close()
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = lock.Exec("ROLLBACK"); _ = lock.Close() })
	restored, err := backup.Restore(context.Background(), dir, master(), backup.Hooks{Step: func(string) error { return nil }})
	if restored || !errors.Is(err, backup.ErrBackup) {
		t.Fatalf("restaurada=%v error=%v", restored, err)
	}
	assertSafeError(t, dir, err)
	if len(setAside(t, dir)) != 0 || exists(pointerPath(dir)) {
		t.Error("se apartó algo con la base ocupada")
	}
	if ids(t, basePath(dir)) != current {
		t.Error("cambió la base")
	}
}
