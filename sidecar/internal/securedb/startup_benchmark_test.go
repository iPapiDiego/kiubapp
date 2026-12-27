package securedb_test

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/securedb"
)

// Prueba manual optativa: crea únicamente datos sintéticos y mide tres arranques.
func TestMedicionArranque500MiB(t *testing.T) {
	if os.Getenv("SECUREDB_MEDIR_500M") != "1" {
		t.Skip("medición manual")
	}
	path := filepath.Join(t.TempDir(), "synthetic.db")
	db, err := securedb.Open(path, testKey(), securedb.Options{MaxConns: 1})
	must(t, err)
	exec(t, db, "CREATE TABLE payload(id INTEGER PRIMARY KEY, body BLOB)")
	tx, err := db.Begin()
	must(t, err)
	for i := 0; i < 125; i++ {
		_, err = tx.Exec("INSERT INTO payload(body) VALUES (zeroblob(4194304))")
		must(t, err)
	}
	must(t, tx.Commit())
	must(t, db.Close())
	info, err := os.Stat(path)
	must(t, err)
	t.Logf("bytes=%d", info.Size())
	for i := 0; i < 3; i++ {
		start := time.Now()
		r, err := securedb.Migrate(context.Background(), path, testKey(), securedb.Hooks{})
		duration := time.Since(start)
		must(t, err)
		if r != securedb.AlreadyEncrypted {
			t.Fatal("resultado inesperado")
		}
		t.Logf("arranque %d: %s", i+1, duration)
	}
}
