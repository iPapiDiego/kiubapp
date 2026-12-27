package securedb_test

import (
	"context"
	"errors"
	"os"
	"testing"

	"whatsapp-app/sidecar/internal/securedb"
)

// Un .encrypting sobrante junto a un original en claro con diario caliente no
// puede impedir el arranque: la validación en solo lectura falla por el
// diario, así que no se borra ese resto y migratePlain lo limpia más adelante.
func TestRestoConDiarioCalienteNoBloqueaElArranque(t *testing.T) {
	for _, c := range crashes {
		t.Run(c.db+"/"+c.name, func(t *testing.T) {
			base := newRollback(t, c.db)
			crashWriter(t, base.path, c.query, c.cache)
			must(t, os.WriteFile(base.path+".encrypting", []byte(marker+" resto"), 0600))

			if err := securedb.CheckSpace(context.Background(), base.dir, []string{base.path}, securedb.Hooks{}); err != nil {
				t.Fatalf("CheckSpace: %v", err)
			}
			if c.cache != 0 && !exists(base.path+".encrypting") {
				t.Fatal("CheckSpace borró el .encrypting pese a no poder validar el original")
			}
			if !plainHas(t, base.path, base.want) {
				t.Fatal("la base original no se puede recuperar")
			}

			res, err := securedb.Migrate(context.Background(), base.path, testKey(), securedb.Hooks{})
			if err != nil || res != securedb.Migrated {
				t.Fatalf("Migrate: %v, %v", res, err)
			}
			assertNoAux(t, base.path)
			assertMigrated(t, base, testKey())
			mustMigrate(t, base, securedb.AlreadyEncrypted)
		})
	}
}

// La cancelación del contexto sí se propaga y tampoco borra el resto.
func TestRestoConContextoCanceladoNoBorraNada(t *testing.T) {
	base := newClosed(t, 10)
	must(t, os.WriteFile(base.path+".encrypting", []byte(marker+" resto"), 0600))
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	err := securedb.CheckSpace(ctx, base.dir, []string{base.path}, securedb.Hooks{})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("CheckSpace: %v, se esperaba context.Canceled", err)
	}
	if !exists(base.path + ".encrypting") {
		t.Fatal("se borró el .encrypting con el contexto cancelado")
	}
	if !plainHas(t, base.path, base.want) {
		t.Fatal("el original cambió")
	}
}
