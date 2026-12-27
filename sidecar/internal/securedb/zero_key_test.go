package securedb_test

import (
	"bytes"
	"context"
	"errors"
	"testing"

	"whatsapp-app/sidecar/internal/securedb"
)

// M1: derivar de una clave ausente no puede fabricar una clave utilizable.
func TestDeriveDeClaveCeroSigueSiendoCero(t *testing.T) {
	derived := securedb.Key{}.Derive("chats.db")
	if derived != (securedb.Key{}) {
		t.Error("Derive de la clave cero devuelve una clave no nula")
	}
	base := newClosed(t, 3)
	before := files(t, base.dir, false)
	_, err := securedb.Migrate(context.Background(), base.path, derived, securedb.Hooks{})
	if !errors.Is(err, securedb.ErrKey) {
		t.Errorf("Migrate con la clave derivada de cero: %v", err)
	}
	assertSameFiles(t, before, files(t, base.dir, false))
}

// M1
func TestReadKeyRechazaClaveDeCeros(t *testing.T) {
	key, err := securedb.ReadKey(bytes.NewReader(make([]byte, 32)))
	if !errors.Is(err, securedb.ErrKey) || key != (securedb.Key{}) {
		t.Errorf("ReadKey de 32 ceros: %v", err)
	}
}
