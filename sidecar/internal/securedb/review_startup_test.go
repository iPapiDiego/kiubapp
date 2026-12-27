package securedb_test

import (
	"context"
	"os"
	"testing"

	"whatsapp-app/sidecar/internal/securedb"
)

// Una corrupción lejana comprueba que el arranque normal no hace integrity_check.
func TestRevisionArranqueNoEscaneaTodaLaBase(t *testing.T) {
	_, path, db := openNew(t, securedb.Options{MaxConns: 1})
	exec(t, db, "CREATE TABLE datos(id INTEGER PRIMARY KEY, valor BLOB)")
	exec(t, db, "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<3000) INSERT INTO datos SELECT i,zeroblob(500) FROM n")
	must(t, db.Close())
	info, err := os.Stat(path)
	must(t, err)
	f, err := os.OpenFile(path, os.O_WRONLY, 0)
	must(t, err)
	_, err = f.WriteAt(make([]byte, 4096), info.Size()-4096)
	must(t, err)
	must(t, f.Close())
	reader, err := securedb.Open(path, testKey(), securedb.Options{ReadOnly: true, MaxConns: 1})
	must(t, err)
	var result string
	integrityErr := reader.QueryRow("PRAGMA integrity_check").Scan(&result)
	must(t, reader.Close())
	if integrityErr == nil && result == "ok" {
		t.Fatal("la corrupción sintética no fue detectada")
	}
	got, err := securedb.Migrate(context.Background(), path, testKey(), securedb.Hooks{})
	must(t, err)
	if got != securedb.AlreadyEncrypted {
		t.Fatalf("resultado: %v", got)
	}
}
