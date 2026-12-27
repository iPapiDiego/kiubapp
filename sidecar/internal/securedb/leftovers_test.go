package securedb_test

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"whatsapp-app/sidecar/internal/securedb"
)

var leftovers = []string{
	".encrypting", ".encrypting-wal", ".encrypting-shm", ".encrypting-journal",
	".plain-wal", ".plain-shm", ".plain-journal",
}

func plantLeftovers(t *testing.T, path string) {
	t.Helper()
	for _, s := range leftovers {
		must(t, os.WriteFile(path+s, []byte(marker+" SQLite format 3"), 0600))
	}
}

func assertNoLeftovers(t *testing.T, path string) {
	t.Helper()
	for _, s := range leftovers {
		if exists(path + s) {
			t.Errorf("queda el resto %s", s)
		}
	}
}

// M2: cifrada que abre bien y sin .plain: los restos se borran.
func TestCifradaSinOriginalLimpiaRestos(t *testing.T) {
	base := newClosed(t, 10)
	mustMigrate(t, base, securedb.Migrated)
	plantLeftovers(t, base.path)
	mustMigrate(t, base, securedb.AlreadyEncrypted)
	assertNoLeftovers(t, base.path)
	assertNoClearText(t, base.dir)
	if got := encryptedDump(t, base.path, testKey()); got != base.want {
		t.Error("el contenido cambió")
	}
}

// M2: el -wal de la base cifrada activa es legítimo y no se toca.
func TestLimpiezaNoTocaElWALCifradoActivo(t *testing.T) {
	_, source, db := openNew(t, securedb.Options{WAL: true, MaxConns: 1})
	exec(t, db, "PRAGMA wal_autocheckpoint=0")
	exec(t, db, "CREATE TABLE datos(v TEXT)")
	exec(t, db, "INSERT INTO datos VALUES(?)", marker)
	dir := workDir(t)
	path := filepath.Join(dir, "chats.db")
	copyFile(t, source, path)
	copyFile(t, source+"-wal", path+"-wal")
	wal, err := os.ReadFile(path + "-wal")
	must(t, err)
	if len(wal) == 0 {
		t.Fatal("la base de prueba no dejó un -wal pendiente")
	}
	plantLeftovers(t, path)

	res, err := securedb.Migrate(context.Background(), path, testKey(), securedb.Hooks{})
	if err != nil || res != securedb.AlreadyEncrypted {
		t.Fatalf("Migrate: %v, %v", res, err)
	}
	after, err := os.ReadFile(path + "-wal")
	if err != nil || string(after) != string(wal) {
		t.Errorf("cambió el -wal activo (%v)", err)
	}
	assertNoLeftovers(t, path)
	assertNoClearText(t, dir)
	reader, err := securedb.Open(clone(t, path), testKey(), securedb.Options{})
	must(t, err)
	defer reader.Close()
	got, err := queryStrings(reader, "SELECT v FROM datos")
	if err != nil || len(got) != 1 || got[0] != marker {
		t.Errorf("se perdieron los datos del -wal: %v", err)
	}
}

// M2: un auxiliar de 0 bytes no bloquea la recuperación.
func TestAuxiliarVacioNoBloqueaLaRecuperacion(t *testing.T) {
	for _, state := range []string{"path ausente", "path de 0 bytes", "path cifrada"} {
		for _, aux := range []string{"-wal", "-journal", ".plain-wal", ".plain-shm", ".plain-journal"} {
			t.Run(state+"/"+aux, func(t *testing.T) {
				base, plain, encrypted := prepared(t)
				copyFile(t, plain, base.path+".plain")
				switch state {
				case "path de 0 bytes":
					must(t, os.WriteFile(base.path, nil, 0600))
				case "path cifrada":
					copyFile(t, encrypted, base.path)
				}
				must(t, os.WriteFile(base.path+aux, nil, 0600))
				res, err := securedb.Migrate(context.Background(), base.path, testKey(), securedb.Hooks{})
				if err != nil || res != securedb.Migrated {
					t.Fatalf("Migrate: %v, %v", res, err)
				}
				assertMigrated(t, base, testKey())
				if exists(base.path + "-journal") {
					t.Error("queda chats.db-journal")
				}
			})
		}
	}
}
