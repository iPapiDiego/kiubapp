package securedb_test

import (
	"database/sql"
	"os"
	"syscall"
	"testing"

	"whatsapp-app/sidecar/internal/securedb"
)

func assertAux0600(t *testing.T, path string, required ...string) {
	t.Helper()
	for _, s := range []string{"-wal", "-shm", "-journal"} {
		if info, err := os.Stat(path + s); err == nil && info.Mode().Perm() != 0600 {
			t.Errorf("%s tiene permisos %o", s, info.Mode().Perm())
		}
	}
	for _, s := range required {
		if !exists(path + s) {
			t.Errorf("la prueba esperaba un %s", s)
		}
	}
}

func walBase(t *testing.T) (string, *sql.DB) {
	t.Helper()
	old := syscall.Umask(0o022)
	t.Cleanup(func() { syscall.Umask(old) })
	_, path, db := openNew(t, securedb.Options{WAL: true, MaxConns: 1})
	exec(t, db, "CREATE TABLE datos(v INTEGER)")
	return path, db
}

// M3: base que quedó en modo WAL y se reabre con WAL:false.
func TestReaperturaSinWALCreaAuxiliares0600(t *testing.T) {
	path, db := walBase(t)
	must(t, db.Close())
	db, err := securedb.Open(path, testKey(), securedb.Options{MaxConns: 1})
	must(t, err)
	defer db.Close()
	exec(t, db, "BEGIN IMMEDIATE")
	exec(t, db, "INSERT INTO datos VALUES(1)")
	assertAux0600(t, path)
	exec(t, db, "COMMIT")
	assertAux0600(t, path)
}

// M3: auxiliares que ya existían con más permisos se corrigen al abrir.
func TestAuxiliaresExistentesPasanA0600(t *testing.T) {
	for name, wal := range map[string]bool{"WAL": true, "sin WAL": false} {
		t.Run(name, func(t *testing.T) {
			path, first := walBase(t)
			exec(t, first, "INSERT INTO datos VALUES(1)")
			for _, s := range []string{"-wal", "-shm"} {
				must(t, os.Chmod(path+s, 0644))
			}
			must(t, os.WriteFile(path+"-journal", nil, 0600))
			must(t, os.Chmod(path+"-journal", 0644))
			db, err := securedb.Open(path, testKey(), securedb.Options{WAL: wal, MaxConns: 1})
			must(t, err)
			defer db.Close()
			assertAux0600(t, path, "-wal", "-shm")
		})
	}
}
