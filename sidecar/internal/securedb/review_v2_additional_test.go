package securedb_test

import (
	"context"
	"errors"
	"os"
	"testing"

	"whatsapp-app/sidecar/internal/securedb"
)

func TestRevisionAuxiliarDesconocidoConOriginalNoSeBorra(t *testing.T) {
	base, plain, _ := prepared(t)
	copyFile(t, plain, base.path+".plain")
	must(t, os.WriteFile(base.path, nil, 0600))
	must(t, os.WriteFile(base.path+"-wal", []byte("contenido no identificable"), 0600))
	before := files(t, base.dir, false)
	_, err := securedb.Migrate(context.Background(), base.path, testKey(), securedb.Hooks{})
	if !errors.Is(err, securedb.ErrCorrupt) {
		t.Fatalf("se esperaba error conservador: %v", err)
	}
	assertSameFiles(t, before, files(t, base.dir, false))
}
