package securedb_test

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"whatsapp-app/sidecar/internal/securedb"
)

func migrate(t testing.TB, path string, hooks securedb.Hooks) (securedb.Result, error) {
	t.Helper()
	return securedb.Migrate(context.Background(), path, testKey(), hooks)
}

func mustMigrate(t testing.TB, base oldBase, want securedb.Result) {
	t.Helper()
	got, err := migrate(t, base.path, securedb.Hooks{})
	must(t, err)
	if got != want {
		t.Errorf("Result = %v, se esperaba %v", got, want)
	}
}

func TestMigraConservandoEsquemaYFilas(t *testing.T) {
	for _, name := range []string{"chats.db", "session.db"} {
		t.Run(name, func(t *testing.T) {
			base := newOld(t, name, 300)
			mustMigrate(t, base, securedb.Migrated)
			assertMigrated(t, base, testKey())
		})
	}
}

func TestMigradaSigueFuncionando(t *testing.T) {
	base := newClosed(t, 5)
	mustMigrate(t, base, securedb.Migrated)
	db, err := securedb.Open(base.path, testKey(), securedb.Options{WAL: true, MaxConns: 1})
	must(t, err)
	defer db.Close()
	exec(t, db, "INSERT INTO drafts(chat_jid,data) VALUES('c@s',x'00')")
	var sequence int
	must(t, db.QueryRow("SELECT sequence FROM drafts WHERE chat_jid='c@s'").Scan(&sequence))
	if sequence != 3 {
		t.Errorf("AUTOINCREMENT perdió su secuencia: %d", sequence)
	}
	exec(t, db, "DELETE FROM messages WHERE id='m1'")
	var receipts int
	must(t, db.QueryRow("SELECT count(*) FROM message_receipts").Scan(&receipts))
	if receipts != 0 {
		t.Error("el disparador no se conservó")
	}
}

func TestMigraciónDejaPermisos0600(t *testing.T) {
	base := newOld(t, "chats.db", 20)
	commonUmask(t)
	mustMigrate(t, base, securedb.Migrated)
	assertPerms(t, base.dir)
}

func TestSinBaseEsFreshYNoCreaNada(t *testing.T) {
	dir := workDir(t)
	got, err := migrate(t, filepath.Join(dir, "chats.db"), securedb.Hooks{})
	must(t, err)
	if got != securedb.Fresh {
		t.Errorf("Result = %v", got)
	}
	if n := len(files(t, dir, false)); n != 0 {
		t.Errorf("se crearon %d archivos", n)
	}
}

func TestSegundaEjecuciónSinCambios(t *testing.T) {
	base := newOld(t, "chats.db", 50)
	mustMigrate(t, base, securedb.Migrated)
	before := files(t, base.dir, false)
	mustMigrate(t, base, securedb.AlreadyEncrypted)
	assertSameFiles(t, before, files(t, base.dir, false))
}

func TestPasosEnOrden(t *testing.T) {
	base := newOld(t, "chats.db", 10)
	var seen []string
	_, err := migrate(t, base.path, securedb.Hooks{Step: func(name string) error {
		seen = append(seen, name)
		return nil
	}})
	must(t, err)
	if !slices.Equal(seen, stepNames) {
		t.Errorf("pasos = %v", seen)
	}
}

func TestOriginalSeBorraSoloTrasReabrir(t *testing.T) {
	base := newOld(t, "chats.db", 30)
	_, err := migrate(t, base.path, securedb.Hooks{Step: func(name string) error {
		switch name {
		case "copy", "verify", "sync", "keep-original":
			if !plainHas(t, base.path, base.want) {
				t.Errorf("antes de %s el original no está íntegro", name)
			}
		case "activate", "reopen":
			if !plainHas(t, base.path+".plain", base.want) {
				t.Errorf("antes de %s falta path.plain íntegro", name)
			}
		case "remove-original":
			if !plainHas(t, base.path+".plain", base.want) {
				t.Error("antes de remove-original falta path.plain íntegro")
			}
			if encryptedDump(t, base.path, testKey()) != base.want {
				t.Error("antes de remove-original la cifrada no está completa")
			}
		}
		return nil
	}})
	must(t, err)
}

// La verificación debe detectar una copia alterada y conservar el original.
func TestCopiaAlteradaNoSeActiva(t *testing.T) {
	alter := map[string]func(t *testing.T, path string){
		"falta una fila": func(t *testing.T, path string) {
			db, err := securedb.Open(path, testKey(), securedb.Options{MaxConns: 1})
			must(t, err)
			defer db.Close()
			exec(t, db, "DELETE FROM messages WHERE id='m2'")
		},
		"páginas dañadas": func(t *testing.T, path string) { damage(t, path) },
	}
	for name, change := range alter {
		t.Run(name, func(t *testing.T) {
			base := newClosed(t, 300)
			_, err := migrate(t, base.path, securedb.Hooks{Step: func(step string) error {
				if step == "verify" {
					change(t, base.path+".encrypting")
				}
				return nil
			}})
			if err == nil {
				t.Error("se dio por buena una copia alterada")
			}
			if !plainHas(t, base.path, base.want) {
				t.Error("el original no está íntegro")
			}
		})
	}
}

// damage sobrescribe todo salvo la primera página.
func damage(t testing.TB, path string) {
	t.Helper()
	b, err := os.ReadFile(path)
	must(t, err)
	if len(b) <= 4096 {
		t.Fatalf("base demasiado pequeña para dañarla: %d", len(b))
	}
	copy(b[4096:], bytes.Repeat([]byte{0x5C}, len(b)-4096))
	must(t, os.WriteFile(path, b, 0600))
}

func TestClaveEquivocadaNoCambiaNada(t *testing.T) {
	try := func(t *testing.T, base oldBase, skipShm bool) {
		before := files(t, base.dir, skipShm)
		_, err := securedb.Migrate(context.Background(), base.path, otherKey(), securedb.Hooks{})
		if !errors.Is(err, securedb.ErrKey) {
			t.Errorf("se esperaba ErrKey, llegó %v", err)
		}
		assertSameFiles(t, before, files(t, base.dir, skipShm))
	}
	t.Run("cifrada", func(t *testing.T) {
		base := newClosed(t, 50)
		mustMigrate(t, base, securedb.Migrated)
		try(t, base, false)
	})
	t.Run("cifrada con wal pendiente", func(t *testing.T) {
		source := filepath.Join(t.TempDir(), "chats.db")
		db, err := securedb.Open(source, testKey(), securedb.Options{WAL: true, MaxConns: 1})
		must(t, err)
		defer db.Close()
		exec(t, db, "PRAGMA wal_autocheckpoint=0")
		fillChats(t, db, 50)
		base := oldBase{dir: workDir(t)}
		base.path = filepath.Join(base.dir, "chats.db")
		copyFile(t, source, base.path)
		copyFile(t, source+"-wal", base.path+"-wal")
		try(t, base, true)
	})
	t.Run("cifrada y original pendiente", func(t *testing.T) {
		base := newClosed(t, 50)
		saved := filepath.Join(t.TempDir(), "original.db")
		copyFile(t, base.path, saved)
		mustMigrate(t, base, securedb.Migrated)
		copyFile(t, saved, base.path+".plain")
		try(t, base, false)
	})
}

func TestArchivoDañado(t *testing.T) {
	t.Run("original en claro", func(t *testing.T) {
		base := newClosed(t, 300)
		damage(t, base.path)
		before := files(t, base.dir, false)
		_, err := migrate(t, base.path, securedb.Hooks{})
		if !errors.Is(err, securedb.ErrCorrupt) {
			t.Errorf("se esperaba ErrCorrupt, llegó %v", err)
		}
		after := files(t, base.dir, false)
		assertSameFiles(t, before, after)
	})
	t.Run("basura", func(t *testing.T) {
		dir := workDir(t)
		path := filepath.Join(dir, "chats.db")
		must(t, os.WriteFile(path, bytes.Repeat([]byte("esto no es una base "), 1000), 0600))
		before := files(t, dir, false)
		_, err := migrate(t, path, securedb.Hooks{})
		// Sin cabecera no se distingue de una base cifrada con otra clave.
		if !errors.Is(err, securedb.ErrKey) && !errors.Is(err, securedb.ErrCorrupt) {
			t.Errorf("error no comparable: %v", err)
		}
		assertSameFiles(t, before, files(t, dir, false))
	})
}

func TestSinEspacioNoTocaNada(t *testing.T) {
	cases := map[string]struct {
		base func(t *testing.T) oldBase
		free func(size int64) uint64
	}{
		"cero":              {func(t *testing.T) oldBase { return newClosed(t, 300) }, func(int64) uint64 { return 0 }},
		"cero con wal":      {func(t *testing.T) oldBase { return newOld(t, "chats.db", 300) }, func(int64) uint64 { return 0 }},
		"la mitad del peso": {func(t *testing.T) oldBase { return newClosed(t, 2000) }, func(n int64) uint64 { return uint64(n / 2) }},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			base := c.base(t)
			info, err := os.Stat(base.path)
			must(t, err)
			before := files(t, base.dir, true)
			var asked []string
			_, err = migrate(t, base.path, securedb.Hooks{FreeBytes: func(dir string) (uint64, error) {
				asked = append(asked, dir)
				return c.free(info.Size()), nil
			}})
			if !errors.Is(err, securedb.ErrNoSpace) {
				t.Errorf("se esperaba ErrNoSpace, llegó %v", err)
			}
			if len(asked) == 0 || filepath.Clean(asked[0]) != base.dir {
				t.Errorf("FreeBytes no recibió el directorio de la base")
			}
			assertSameFiles(t, before, files(t, base.dir, true))
		})
	}
}

func TestErrorAlMedirEspacioNoTocaNada(t *testing.T) {
	base := newClosed(t, 10)
	before := files(t, base.dir, false)
	_, err := migrate(t, base.path, securedb.Hooks{FreeBytes: func(string) (uint64, error) {
		return 0, errors.New("sin datos del disco")
	}})
	if err == nil {
		t.Error("se migró sin saber el espacio libre")
	}
	assertSameFiles(t, before, files(t, base.dir, false))
}

func TestContextoCanceladoNoPierdeNada(t *testing.T) {
	base := newClosed(t, 10)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := securedb.Migrate(ctx, base.path, testKey(), securedb.Hooks{}); err == nil {
		t.Error("se ignoró la cancelación")
	}
	if !plainHas(t, base.path, base.want) {
		t.Error("el original no está íntegro")
	}
}
