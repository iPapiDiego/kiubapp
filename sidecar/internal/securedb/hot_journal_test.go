package securedb_test

import (
	"bytes"
	"context"
	"errors"
	"os"
	osexec "os/exec"
	"path/filepath"
	"strconv"
	"syscall"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/securedb"
)

const (
	writerPath  = "SECUREDB_WRITER_PATH"
	writerSQL   = "SECUREDB_WRITER_SQL"
	writerCache = "SECUREDB_WRITER_CACHE"
)

// TestEscritorQueMuere solo actúa en el proceso hijo: modifica en modo rollback
// y muere sin confirmar.
func TestEscritorQueMuere(t *testing.T) {
	path := os.Getenv(writerPath)
	if path == "" {
		t.Skip("solo para el proceso hijo")
	}
	db := openPlain(t, path)
	exec(t, db, "PRAGMA journal_mode=DELETE")
	if n, _ := strconv.Atoi(os.Getenv(writerCache)); n > 0 {
		exec(t, db, "PRAGMA cache_size="+strconv.Itoa(n))
	}
	exec(t, db, "BEGIN IMMEDIATE")
	exec(t, db, os.Getenv(writerSQL))
	must(t, syscall.Kill(os.Getpid(), syscall.SIGKILL))
	time.Sleep(10 * time.Second)
}

// crashWriter deja path con un -journal pendiente. Una caché pequeña obliga a
// escribir páginas sin confirmar en la propia base.
func crashWriter(t testing.TB, path, query string, cache int) {
	t.Helper()
	cmd := osexec.Command(os.Args[0], "-test.run=^TestEscritorQueMuere$", "-test.timeout=30s")
	cmd.Env = append(os.Environ(), writerPath+"="+path, writerSQL+"="+query, writerCache+"="+strconv.Itoa(cache))
	out, err := cmd.CombinedOutput()
	if !killed(err) {
		t.Fatalf("el hijo no murió a mitad de la transacción: %v\n%s", err, out)
	}
	if info, err := os.Stat(path + "-journal"); err != nil || info.Size() == 0 {
		t.Fatal("la base de prueba no dejó un -journal pendiente")
	}
}

// newRollback es una base cerrada en modo rollback, con filas grandes.
func newRollback(t testing.TB, name string) oldBase {
	t.Helper()
	path := filepath.Join(workDir(t), name)
	db := openPlain(t, path)
	if name == "session.db" {
		fillSession(t, db, 100)
		exec(t, db, "UPDATE whatsmeow_sessions SET session=CAST(?||hex(zeroblob(500)) AS BLOB)", marker)
	} else {
		fillChats(t, db, 300)
	}
	want := snapshot(t, db)
	must(t, db.Close())
	return oldBase{dir: filepath.Dir(path), path: path, want: want}
}

type crash struct {
	db, name, query string
	cache           int
}

var crashes = []crash{
	{"chats.db", "páginas ya escritas", "UPDATE messages SET data=CAST(json_object('text','sin-confirmar','pad',hex(zeroblob(500))) AS BLOB)", 1},
	{"chats.db", "solo diario", "UPDATE messages SET data=x'7b7d' WHERE id='m1'", 0},
	{"session.db", "páginas ya escritas", "UPDATE whatsmeow_sessions SET session=zeroblob(1000)", 1},
	{"session.db", "solo diario", "UPDATE whatsmeow_sessions SET session=x'00' WHERE their_id='c1'", 0},
}

func assertNoAux(t testing.TB, path string) {
	t.Helper()
	for _, s := range []string{"-wal", "-shm", "-journal"} {
		if exists(path + s) {
			t.Errorf("queda %s%s", filepath.Base(path), s)
		}
	}
}

// G2: el -journal de la base antigua se resuelve antes de copiar.
func TestDiarioCalienteSeRecuperaAntesDeCopiar(t *testing.T) {
	for _, c := range crashes {
		t.Run(c.db+"/"+c.name, func(t *testing.T) {
			base := newRollback(t, c.db)
			crashWriter(t, base.path, c.query, c.cache)
			journal, err := os.ReadFile(base.path + "-journal")
			must(t, err)
			if !bytes.Contains(journal, []byte(marker)) {
				t.Fatal("el diario de prueba no tiene texto en claro")
			}
			if !plainHas(t, base.path, base.want) {
				t.Fatal("la base de prueba no se puede recuperar")
			}
			res, err := securedb.Migrate(context.Background(), base.path, testKey(), securedb.Hooks{Step: func(s string) error {
				if s == "activate" {
					assertNoAux(t, base.path)
				}
				return nil
			}})
			if err != nil || res != securedb.Migrated {
				t.Fatalf("Migrate: %v, %v", res, err)
			}
			assertNoAux(t, base.path)
			assertMigrated(t, base, testKey())
			mustMigrate(t, base, securedb.AlreadyEncrypted)
		})
	}
}

// G2: instalación que ya quedó a medias (path cifrada, .plain completa y el
// -journal en claro de la original con el nombre activo).
func TestInstalacionAMediasConDiarioEnClaro(t *testing.T) {
	for _, c := range crashes {
		if c.cache != 0 {
			continue // .plain está completa: la base principal no llegó a cambiar.
		}
		t.Run(c.db, func(t *testing.T) {
			base := newRollback(t, c.db)
			encrypted := oldBase{dir: t.TempDir(), want: base.want}
			encrypted.path = filepath.Join(encrypted.dir, c.db)
			copyFile(t, base.path, encrypted.path)
			mustMigrate(t, encrypted, securedb.Migrated)

			crashWriter(t, base.path, c.query, c.cache)
			copyFile(t, base.path, base.path+".plain")
			copyFile(t, encrypted.path, base.path)

			res, err := securedb.Migrate(context.Background(), base.path, testKey(), securedb.Hooks{})
			if err != nil || res != securedb.Migrated {
				t.Fatalf("la instalación sigue bloqueada: %v, %v", res, err)
			}
			assertNoAux(t, base.path)
			assertMigrated(t, base, testKey())
		})
	}
}

// G2: un -journal que SQLite no ha resuelto (otro escritor activo) no se borra
// ni se separa de su base.
func TestDiarioSinResolverNoSeToca(t *testing.T) {
	base := newRollback(t, "chats.db")
	db := openPlain(t, base.path)
	defer db.Close()
	exec(t, db, "BEGIN IMMEDIATE")
	exec(t, db, "UPDATE messages SET data=x'7b7d' WHERE id='m1'")
	before := files(t, base.dir, false)
	if len(before) != 2 {
		t.Fatalf("se esperaban la base y su diario, hay %d archivos", len(before))
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	_, err := securedb.Migrate(ctx, base.path, testKey(), securedb.Hooks{})
	if !errors.Is(err, securedb.ErrBusy) && !errors.Is(err, securedb.ErrCorrupt) {
		t.Errorf("se esperaba ErrBusy o ErrCorrupt, llegó %v", err)
	}
	assertSameFiles(t, before, files(t, base.dir, false))
	exec(t, db, "ROLLBACK")
}

// G2: un -journal inservible no puede acabar en un error genérico: o SQLite lo
// descarta y se migra, o el error es tipado y la base queda igual.
func TestDiarioBasuraSeResuelveOErrorTipado(t *testing.T) {
	base := newClosed(t, 10)
	must(t, os.WriteFile(base.path+"-journal", bytes.Repeat([]byte{0x9E}, 4096), 0600))
	original, err := os.ReadFile(base.path)
	must(t, err)
	res, err := securedb.Migrate(context.Background(), base.path, testKey(), securedb.Hooks{})
	if err == nil {
		if res != securedb.Migrated {
			t.Fatalf("resultado: %v", res)
		}
		assertNoAux(t, base.path)
		assertMigrated(t, base, testKey())
		return
	}
	if !errors.Is(err, securedb.ErrBusy) && !errors.Is(err, securedb.ErrCorrupt) {
		t.Errorf("error sin tipo: %v", err)
	}
	if got, _ := os.ReadFile(base.path); !bytes.Equal(got, original) {
		t.Error("cambió la base original")
	}
}
