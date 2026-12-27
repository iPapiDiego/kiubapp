package securedb_test

import (
	"context"
	"errors"
	"os"
	"testing"

	"whatsapp-app/sidecar/internal/securedb"
)

// plainPair deja path sin cifrar (una base nueva, como la que crearía la 1.3.0)
// junto a path.plain, que conserva los datos buenos.
func plainPair(t *testing.T) oldBase {
	t.Helper()
	base := newClosed(t, 10)
	copyFile(t, base.path, base.path+".plain")
	must(t, os.Remove(base.path))
	db := openPlain(t, base.path)
	exec(t, db, chatsSchema)
	exec(t, db, "INSERT INTO chats VALUES('nuevo@s',x'01')")
	must(t, db.Close())
	return base
}

// G1: con dos bases sin cifrar no se cambia, crea ni borra ningún archivo.
func TestConflictoBaseEnClaroJuntoAOriginalConservado(t *testing.T) {
	cases := map[string]func(t *testing.T, base oldBase){
		"ambas cerradas": func(*testing.T, oldBase) {},
		"restos de migración": func(t *testing.T, base oldBase) {
			for _, s := range []string{".encrypting", ".encrypting-journal", ".plain-wal", ".plain-journal"} {
				must(t, os.WriteFile(base.path+s, []byte("resto "+s), 0600))
			}
		},
		"path con -wal pendiente": func(t *testing.T, base oldBase) {
			other := newOld(t, "chats.db", 3)
			copyFile(t, other.path, base.path)
			copyFile(t, other.path+"-wal", base.path+"-wal")
		},
		"path con -journal a medias": func(t *testing.T, base oldBase) {
			crashWriter(t, base.path, "UPDATE chats SET data=x'02'", 0)
		},
		"original conservado vacío": func(t *testing.T, base oldBase) {
			must(t, os.WriteFile(base.path+".plain", nil, 0600))
		},
	}
	for name, arrange := range cases {
		t.Run(name, func(t *testing.T) {
			base := plainPair(t)
			arrange(t, base)
			before := files(t, base.dir, false)
			_, err := securedb.Migrate(context.Background(), base.path, testKey(), securedb.Hooks{})
			if !errors.Is(err, securedb.ErrConflict) {
				t.Errorf("se esperaba ErrConflict, llegó %v", err)
			}
			assertSameFiles(t, before, files(t, base.dir, false))
		})
	}
}

// G1: un destino que aparece justo antes de un renombrado no se pisa.
func TestRenombradoNoPisaDestinoExistente(t *testing.T) {
	for step, suffix := range map[string]string{"keep-original": ".plain", "activate": ""} {
		t.Run(step, func(t *testing.T) {
			base := newClosed(t, 10)
			planted := []byte("archivo ajeno que no se puede pisar")
			_, err := securedb.Migrate(context.Background(), base.path, testKey(), securedb.Hooks{Step: func(s string) error {
				if s == step {
					return os.WriteFile(base.path+suffix, planted, 0600)
				}
				return nil
			}})
			if err == nil {
				t.Error("Migrate no informó del destino ocupado")
			}
			got, readErr := os.ReadFile(base.path + suffix)
			if readErr != nil || string(got) != string(planted) {
				t.Errorf("se pisó o borró el destino chats.db%s (error de lectura: %v)", suffix, readErr)
			}
			original := base.path
			if step == "activate" {
				original = base.path + ".plain"
			}
			if !plainHas(t, original, base.want) {
				t.Error("se perdió el original")
			}
		})
	}
}
