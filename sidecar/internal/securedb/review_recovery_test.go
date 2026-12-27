package securedb_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/securedb"
)

func TestRevisionRecuperaOriginalAnteCeroBytes(t *testing.T) {
	base, plain, _ := prepared(t)
	copyFile(t, plain, base.path+".plain")
	must(t, os.WriteFile(base.path, nil, 0600))
	result, err := securedb.Migrate(context.Background(), base.path, testKey(), securedb.Hooks{})
	must(t, err)
	if result != securedb.Migrated {
		t.Fatalf("resultado: %v", result)
	}
	assertMigrated(t, base, testKey())
}

func TestRevisionNoBorraOriginalAnteBaseVacia(t *testing.T) {
	base, plain, _ := prepared(t)
	copyFile(t, plain, base.path+".plain")
	db, err := securedb.Open(base.path, testKey(), securedb.Options{MaxConns: 1})
	must(t, err)
	exec(t, db, "CREATE TABLE vacia(id INTEGER); DROP TABLE vacia")
	must(t, db.Close())
	before := files(t, base.dir, false)
	_, err = securedb.Migrate(context.Background(), base.path, testKey(), securedb.Hooks{})
	if !errors.Is(err, securedb.ErrCorrupt) {
		t.Fatalf("se esperaba error de integridad, llegó %v", err)
	}
	assertSameFiles(t, before, files(t, base.dir, false))
	if !plainHas(t, base.path+".plain", base.want) {
		t.Fatal("se perdió el original")
	}
}

func TestRevisionBloqueoYCancelacionDuranteApertura(t *testing.T) {
	_, path, db := openNew(t, securedb.Options{MaxConns: 1})
	exec(t, db, "CREATE TABLE datos(id INTEGER)")
	exec(t, db, "BEGIN EXCLUSIVE")
	defer db.Exec("ROLLBACK")
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	_, err := securedb.Migrate(ctx, path, testKey(), securedb.Hooks{})
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("esperado plazo agotado: %v", err)
	}
	_, err = securedb.Migrate(context.Background(), path, testKey(), securedb.Hooks{})
	if !errors.Is(err, securedb.ErrBusy) {
		t.Fatalf("esperada base ocupada: %v", err)
	}
}

func TestRevisionCancelacionEnMigracion(t *testing.T) {
	base := newClosed(t, 3)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	_, err := securedb.Migrate(ctx, base.path, testKey(), securedb.Hooks{Step: func(s string) error {
		if s == "copy" {
			cancel()
		}
		return nil
	}})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("esperada cancelación: %v", err)
	}
	if !plainHas(t, base.path, base.want) {
		t.Fatal("se perdió el original")
	}
}

func TestRevisionErrorDeLecturaNoSeConfundeConClave(t *testing.T) {
	path := t.TempDir()
	_, err := securedb.Migrate(context.Background(), path, testKey(), securedb.Hooks{})
	if err == nil || errors.Is(err, securedb.ErrKey) || errors.Is(err, securedb.ErrCorrupt) {
		t.Fatalf("error de lectura mal clasificado: %v", err)
	}
}

func TestRevisionNoBorraOriginalSiFaltanFilas(t *testing.T) {
	base, plain, encrypted := prepared(t)
	copyFile(t, encrypted, base.path)
	db, err := securedb.Open(base.path, testKey(), securedb.Options{MaxConns: 1})
	must(t, err)
	exec(t, db, "DELETE FROM messages WHERE id='m1'")
	must(t, db.Close())
	copyFile(t, plain, base.path+".plain")
	before := files(t, base.dir, false)
	_, err = securedb.Migrate(context.Background(), base.path, testKey(), securedb.Hooks{})
	if !errors.Is(err, securedb.ErrCorrupt) {
		t.Fatalf("se aceptó una base incompleta: %v", err)
	}
	assertSameFiles(t, before, files(t, base.dir, false))
}

func TestRevisionNoMueveOriginalDudoso(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "chats.db")
	must(t, os.WriteFile(path, nil, 0600))
	must(t, os.WriteFile(path+".plain", []byte("dañado"), 0600))
	before := files(t, dir, false)
	_, err := securedb.Migrate(context.Background(), path, testKey(), securedb.Hooks{})
	if !errors.Is(err, securedb.ErrCorrupt) {
		t.Fatalf("se esperaba error: %v", err)
	}
	assertSameFiles(t, before, files(t, dir, false))
}
