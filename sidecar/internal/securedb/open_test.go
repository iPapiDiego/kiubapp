package securedb_test

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/securedb"
)

func openNew(t testing.TB, opts securedb.Options) (string, string, *sql.DB) {
	t.Helper()
	dir := workDir(t)
	path := filepath.Join(dir, "chats.db")
	db, err := securedb.Open(path, testKey(), opts)
	must(t, err)
	t.Cleanup(func() { db.Close() })
	return dir, path, db
}

func TestOpenCifraBaseWALYSHM(t *testing.T) {
	dir, path, db := openNew(t, securedb.Options{WAL: true, MaxConns: 1})
	exec(t, db, "PRAGMA wal_autocheckpoint=0")
	fillChats(t, db, 200)
	if !exists(path+"-wal") || !exists(path+"-shm") {
		t.Fatal("WAL: faltan -wal o -shm")
	}
	assertNoClearText(t, dir) // con el WAL pendiente
	exec(t, db, "PRAGMA wal_checkpoint(TRUNCATE)")
	must(t, db.Close())
	assertNoClearText(t, dir)
}

func TestDiarioDeRetrocesoCifrado(t *testing.T) {
	dir, path, db := openNew(t, securedb.Options{MaxConns: 1})
	fillChats(t, db, 500)
	exec(t, db, "PRAGMA cache_size=1")
	tx, err := db.Begin()
	must(t, err)
	defer tx.Rollback()
	_, err = tx.Exec("UPDATE messages SET data=CAST(json_object('text',?||id) AS BLOB)", marker)
	must(t, err)
	if !exists(path + "-journal") {
		t.Fatal("se esperaba un -journal en disco sin WAL")
	}
	assertNoClearText(t, dir)
}

// commonUmask fija la máscara habitual (022) para que el 0600 lo ponga el paquete
// y no el entorno; si el paquete ya la restringió a 077, la respeta.
func commonUmask(t testing.TB) {
	old := syscall.Umask(0)
	if old&0077 == 0077 {
		syscall.Umask(old)
		return
	}
	syscall.Umask(0022)
	t.Cleanup(func() { syscall.Umask(old) })
}

func TestOpenPermisos0600(t *testing.T) {
	commonUmask(t)
	dir, _, db := openNew(t, securedb.Options{WAL: true, MaxConns: 1})
	fillChats(t, db, 5)
	assertPerms(t, dir)
}

func assertPerms(t testing.TB, dir string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	must(t, err)
	for _, e := range entries {
		info, err := e.Info()
		must(t, err)
		if info.Mode().Perm() != 0600 {
			t.Errorf("%s tiene permisos %v", e.Name(), info.Mode().Perm())
		}
	}
}

// checkConns retiene n conexiones a la vez y revisa los PRAGMA de cada una.
func checkConns(t *testing.T, db *sql.DB, n int) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	for i := range n {
		conn, err := db.Conn(ctx)
		must(t, err)
		defer conn.Close()
		for pragma, ok := range map[string]func(int) bool{
			"foreign_keys":  func(v int) bool { return v == 1 },
			"secure_delete": func(v int) bool { return v == 1 },
			"temp_store":    func(v int) bool { return v == 2 },
			"busy_timeout":  func(v int) bool { return v >= 5000 },
		} {
			var v int
			must(t, conn.QueryRowContext(ctx, "PRAGMA "+pragma).Scan(&v))
			if !ok(v) {
				t.Errorf("conexión %d: %s=%d", i, pragma, v)
			}
		}
		var rows int
		must(t, conn.QueryRowContext(ctx, "SELECT count(*) FROM messages").Scan(&rows))
	}
}

func TestPragmasEnTodasLasConexiones(t *testing.T) {
	_, path, writer := openNew(t, securedb.Options{WAL: true, MaxConns: 1})
	fillChats(t, writer, 3)
	checkConns(t, writer, 1)
	var mode string
	must(t, writer.QueryRow("PRAGMA journal_mode").Scan(&mode))
	if mode != "wal" {
		t.Errorf("journal_mode=%s con WAL", mode)
	}
	for name, opts := range map[string]securedb.Options{
		"lectoras": {ReadOnly: true, WAL: true, MaxConns: 4},
		"varias":   {WAL: true, MaxConns: 4},
	} {
		t.Run(name, func(t *testing.T) {
			db, err := securedb.Open(path, testKey(), opts)
			must(t, err)
			defer db.Close()
			if got := db.Stats().MaxOpenConnections; got != 4 {
				t.Errorf("MaxConns=4 da %d", got)
			}
			checkConns(t, db, 4)
			db.SetMaxIdleConns(0) // obliga a recrear las conexiones
			checkConns(t, db, 4)
		})
	}
}

func TestSinWALNoActivaWAL(t *testing.T) {
	_, path, db := openNew(t, securedb.Options{MaxConns: 1})
	exec(t, db, "CREATE TABLE t(a)")
	var mode string
	must(t, db.QueryRow("PRAGMA journal_mode").Scan(&mode))
	if mode == "wal" || exists(path+"-wal") {
		t.Errorf("sin Options.WAL quedó en %s", mode)
	}
}

func TestReadOnlyNoEscribeNiCrea(t *testing.T) {
	_, path, writer := openNew(t, securedb.Options{WAL: true, MaxConns: 1})
	fillChats(t, writer, 3)
	reader, err := securedb.Open(path, testKey(), securedb.Options{ReadOnly: true, WAL: true, MaxConns: 2})
	must(t, err)
	defer reader.Close()
	if _, err := reader.Exec("DELETE FROM messages"); err == nil {
		t.Error("ReadOnly permitió borrar")
	}
	missing := filepath.Join(workDir(t), "no-existe.db")
	db, err := securedb.Open(missing, testKey(), securedb.Options{ReadOnly: true})
	if err == nil {
		db.Close()
		t.Error("ReadOnly abrió una base inexistente")
	}
	if exists(missing) {
		t.Error("ReadOnly creó la base")
	}
}

func TestLectorAbiertoNoBloqueaAlEscritor(t *testing.T) {
	_, path, writer := openNew(t, securedb.Options{WAL: true, MaxConns: 1})
	fillChats(t, writer, 100)
	reader, err := securedb.Open(path, testKey(), securedb.Options{ReadOnly: true, WAL: true, MaxConns: 4})
	must(t, err)
	defer reader.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	tx, err := reader.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	must(t, err)
	defer tx.Rollback()
	count := func() (n int) {
		must(t, tx.QueryRow("SELECT count(*) FROM messages").Scan(&n))
		return n
	}
	before := count()
	rows, err := tx.Query("SELECT id FROM messages")
	must(t, err)
	defer rows.Close()
	rows.Next() // cursor a medias
	start := time.Now()
	_, err = writer.ExecContext(ctx, "INSERT INTO messages VALUES('a@s','nuevo',999,NULL,x'7b7d')")
	must(t, err)
	if d := time.Since(start); d > 2*time.Second {
		t.Errorf("el escritor esperó %v", d)
	}
	if got := count(); got != before {
		t.Errorf("la instantánea cambió: %d -> %d", before, got)
	}
	must(t, rows.Close())
	must(t, tx.Commit())
	var after int
	must(t, reader.QueryRow("SELECT count(*) FROM messages").Scan(&after))
	if after != before+1 {
		t.Errorf("el lector no ve lo nuevo: %d", after)
	}
}

func TestOpenClaveEquivocadaNoCambiaNada(t *testing.T) {
	dir, path, db := openNew(t, securedb.Options{MaxConns: 1})
	fillChats(t, db, 50)
	must(t, db.Close())
	before := files(t, dir, false)
	for _, opts := range []securedb.Options{{}, {WAL: true}, {ReadOnly: true}} {
		bad, err := securedb.Open(path, otherKey(), opts)
		if err == nil {
			bad.Close()
		}
		if !errors.Is(err, securedb.ErrKey) {
			t.Errorf("%+v: se esperaba ErrKey, llegó %v", opts, err)
		}
		assertSameFiles(t, before, files(t, dir, false))
	}
}

func TestOpenNoAbreUnaBaseEnClaro(t *testing.T) {
	base := newClosed(t, 5)
	before := files(t, base.dir, false)
	db, err := securedb.Open(base.path, testKey(), securedb.Options{})
	if err == nil {
		db.Close()
		t.Fatal("Open aceptó una base sin cifrar")
	}
	assertSameFiles(t, before, files(t, base.dir, false))
}
