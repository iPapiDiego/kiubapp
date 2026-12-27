package securedb_test

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"whatsapp-app/sidecar/internal/securedb"
)

func TestDecisionesClaveYFresh(t *testing.T) {
	var k securedb.Key
	for i := range k {
		k[i] = byte(i)
	}
	derived := k.Derive("chats.db")
	if hex.EncodeToString(derived[:]) != "6f7531a248f93a384277a48e4501b1b0644975d5d7ee7eecaafe76d98c27a1ee" {
		t.Fatal("HKDF cambió")
	}
	if fmt.Sprintf("%d", k) != "[clave]" {
		t.Fatal("formato filtra clave")
	}
	b, e := json.Marshal(k)
	must(t, e)
	if string(b) != `"[clave]"` {
		t.Fatal("JSON filtra clave")
	}
	path := filepath.Join(t.TempDir(), "empty.db")
	must(t, os.WriteFile(path, nil, 0600))
	result, e := securedb.Migrate(context.Background(), path, k, securedb.Hooks{})
	must(t, e)
	if result != securedb.Fresh {
		t.Fatal("archivo vacío no es Fresh")
	}
	if _, e = securedb.Open(path, securedb.Key{}, securedb.Options{}); !errors.Is(e, securedb.ErrKey) {
		t.Fatal("Open aceptó clave cero")
	}
	if _, e = securedb.Migrate(context.Background(), path, securedb.Key{}, securedb.Hooks{}); !errors.Is(e, securedb.ErrKey) {
		t.Fatal("Migrate aceptó clave cero")
	}
}

func TestDecisionesForeignKeysYMetadatos(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy.db")
	db := openPlain(t, path)
	exec(t, db, "PRAGMA foreign_keys=OFF")
	exec(t, db, `CREATE TABLE "padre raro" (id INTEGER PRIMARY KEY); CREATE TABLE "hija "" rara" (id INTEGER REFERENCES "padre raro"(id)); INSERT INTO "hija "" rara" VALUES(7); PRAGMA application_id=12345; PRAGMA user_version=77`)
	must(t, db.Close())
	sentinel := errors.New("interrumpido")
	_, e := securedb.Migrate(context.Background(), path, testKey(), securedb.Hooks{Step: func(s string) error {
		if s == "copy" {
			return sentinel
		}
		return nil
	}})
	if !errors.Is(e, sentinel) {
		t.Fatal("el error del hook no se conserva")
	}
	_, e = securedb.Migrate(context.Background(), path, testKey(), securedb.Hooks{})
	must(t, e)
	dst, e := securedb.Open(path, testKey(), securedb.Options{ReadOnly: true})
	must(t, e)
	defer dst.Close()
	var app, version, n int
	must(t, dst.QueryRow("PRAGMA application_id").Scan(&app))
	must(t, dst.QueryRow("PRAGMA user_version").Scan(&version))
	must(t, dst.QueryRow("SELECT count(*) FROM pragma_foreign_key_check").Scan(&n))
	if app != 12345 || version != 77 || n != 1 {
		t.Fatalf("metadatos o violaciones distintos: %d %d %d", app, version, n)
	}
}

func TestVerificacionRechazaCambiosDeEsquemaConConteosIguales(t *testing.T) {
	base := newClosed(t, 2)
	_, err := securedb.Migrate(context.Background(), base.path, testKey(), securedb.Hooks{Step: func(step string) error {
		if step != "verify" {
			return nil
		}
		db, e := securedb.Open(base.path+".encrypting", testKey(), securedb.Options{MaxConns: 1})
		if e != nil {
			return e
		}
		defer db.Close()
		_, e = db.Exec("DROP INDEX message_order; CREATE INDEX indice_distinto ON messages(id)")
		return e
	}})
	if !errors.Is(err, securedb.ErrCorrupt) {
		t.Fatalf("se aceptó un esquema distinto: %v", err)
	}
	if !plainHas(t, base.path, base.want) {
		t.Fatal("se alteró el original")
	}
}
