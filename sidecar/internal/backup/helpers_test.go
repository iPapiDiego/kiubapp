package backup_test

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"whatsapp-app/sidecar/internal/backup"
	"whatsapp-app/sidecar/internal/securedb"
)

// Todos los datos son inventados.
const (
	marker = "MARCA-EN-CLARO-9c41d2"
	epochA = "cuenta-inventada-a"
	epochB = "cuenta-inventada-b"
)

var (
	ensureSteps  = []string{"copy", "verify", "sync", "activate", "generation"}
	restoreSteps = []string{"check", "copy", "verify", "set-aside", "activate", "clear-request"}
	// sessionBytes no es una base: nadie debe abrir session.db.
	sessionBytes = []byte("sesión inventada que nunca debe cambiar")
)

func master() (k securedb.Key) {
	for i := range k {
		k[i] = byte(0xA1 + i)
	}
	return k
}

func otherMaster() (k securedb.Key) {
	for i := range k {
		k[i] = byte(0x31 + i)
	}
	return k
}

func chatsKey() securedb.Key { return master().Derive("chats.db") }

func must(t testing.TB, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func exists(path string) bool {
	_, err := os.Lstat(path)
	return err == nil
}

func basePath(dir string) string    { return filepath.Join(dir, "chats.db") }
func copyPath(dir string) string    { return filepath.Join(dir, "copia", "chats.db") }
func infoPath(dir string) string    { return filepath.Join(dir, "copia", "info.json") }
func pendingPath(dir string) string { return filepath.Join(dir, "copia", "chats.db.copiando") }
func requestPath(dir string) string { return filepath.Join(dir, "copia", "restaurar") }
func pointerPath(dir string) string { return filepath.Join(dir, "copia", "restaurando.json") }
func accountPath(dir string) string { return filepath.Join(dir, "cuenta-actual") }
func genPath(dir string) string     { return filepath.Join(dir, "data-generation") }

// newDir crea una carpeta wa con session.db y comprueba al terminar la prueba
// que no cambió ni un byte ni se copió a ningún sitio.
func newDir(t testing.TB) string {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "Datos de José – 100% #1 ¿ñ?", "wa")
	must(t, os.MkdirAll(dir, 0700))
	must(t, os.WriteFile(filepath.Join(dir, "session.db"), sessionBytes, 0600))
	t.Cleanup(func() {
		got, err := os.ReadFile(filepath.Join(dir, "session.db"))
		if err != nil || string(got) != string(sessionBytes) {
			t.Errorf("session.db cambió o desapareció (%v)", err)
		}
		_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
			if err == nil && !d.IsDir() && p != filepath.Join(dir, "session.db") &&
				strings.HasPrefix(d.Name(), "session.db") {
				t.Errorf("hay una copia de la sesión: %s", d.Name())
			}
			return nil
		})
	})
	return dir
}

func openDB(t testing.TB, path string) *sql.DB {
	t.Helper()
	db, err := securedb.Open(path, chatsKey(), securedb.Options{WAL: true, MaxConns: 1})
	must(t, err)
	return db
}

func run(t testing.TB, db *sql.DB, query string, args ...any) {
	t.Helper()
	if _, err := db.Exec(query, args...); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
}

// newBase crea en dir una chats.db cifrada y cerrada con rows mensajes.
func newBase(t testing.TB, dir, epoch string, rows int) {
	t.Helper()
	db := openDB(t, basePath(dir))
	run(t, db, "CREATE TABLE app_metadata (key TEXT PRIMARY KEY,value TEXT NOT NULL)")
	run(t, db, "CREATE TABLE messages (id TEXT PRIMARY KEY, data BLOB NOT NULL)")
	run(t, db, "CREATE INDEX message_data ON messages(data)")
	run(t, db, "INSERT INTO app_metadata VALUES('account_epoch',?)", epoch)
	run(t, db, "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<?) "+
		"INSERT INTO messages SELECT printf('m%05d',i), CAST(?||printf('%0300d',i) AS BLOB) FROM n", rows, marker)
	must(t, db.Close())
}

// addRow añade un mensaje reconocible y cierra la base.
func addRow(t testing.TB, dir, id string) {
	t.Helper()
	db := openDB(t, basePath(dir))
	run(t, db, "INSERT INTO messages VALUES(?,?)", id, []byte(marker))
	must(t, db.Close())
}

// leaveWAL deja el mensaje id solo en el -wal, como tras un cierre brusco.
func leaveWAL(t testing.TB, dir, id string) {
	t.Helper()
	db := openDB(t, basePath(dir))
	run(t, db, "PRAGMA wal_autocheckpoint=0")
	run(t, db, "INSERT INTO messages VALUES(?,?)", id, []byte(marker))
	saved := map[string][]byte{}
	for _, s := range []string{"", "-wal"} {
		b, err := os.ReadFile(basePath(dir) + s)
		must(t, err)
		saved[s] = b
	}
	must(t, db.Close())
	for _, s := range []string{"-wal", "-shm", "-journal"} {
		_ = os.Remove(basePath(dir) + s)
	}
	for s, b := range saved {
		must(t, os.WriteFile(basePath(dir)+s, b, 0600))
	}
	if len(saved["-wal"]) == 0 {
		t.Fatal("la base de prueba no dejó un -wal pendiente")
	}
}

func copyFile(t testing.TB, from, to string) {
	t.Helper()
	b, err := os.ReadFile(from)
	must(t, err)
	must(t, os.WriteFile(to, b, 0600))
}

// ids abre un clon de path y su -wal (sin tocar el original), exige que esté
// sano y devuelve la cuenta, el número de filas y el último identificador.
func ids(t testing.TB, path string) string {
	t.Helper()
	if !exists(path) {
		t.Fatalf("falta la base %s", filepath.Base(path))
	}
	to := filepath.Join(t.TempDir(), "clon.db")
	copyFile(t, path, to)
	for _, s := range []string{"-wal", "-journal"} {
		if exists(path + s) {
			copyFile(t, path+s, to+s)
		}
	}
	db, err := securedb.Open(to, chatsKey(), securedb.Options{MaxConns: 1})
	must(t, err)
	defer db.Close()
	var check, out string
	must(t, db.QueryRow("PRAGMA integrity_check").Scan(&check))
	if check != "ok" {
		t.Fatalf("base dañada: %s", check)
	}
	must(t, db.QueryRow("SELECT (SELECT value FROM app_metadata WHERE key='account_epoch')||' '||"+
		"count(*)||' '||max(id) FROM messages").Scan(&out))
	return out
}

// files devuelve el hash de cada archivo de dir; -shm es un índice volátil.
func files(t testing.TB, dir string) map[string][32]byte {
	t.Helper()
	out := map[string][32]byte{}
	must(t, filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasSuffix(p, "-shm") {
			return err
		}
		b, err := os.ReadFile(p)
		out[strings.TrimPrefix(p, dir)] = sha256.Sum256(b)
		return err
	}))
	return out
}

func assertSameFiles(t testing.TB, before, after map[string][32]byte) {
	t.Helper()
	for name, sum := range before {
		if got, ok := after[name]; !ok {
			t.Errorf("desapareció %s", name)
		} else if got != sum {
			t.Errorf("cambió %s", name)
		}
	}
	for name := range after {
		if _, ok := before[name]; !ok {
			t.Errorf("apareció %s", name)
		}
	}
}

// setAside devuelve las bases apartadas.
func setAside(t testing.TB, dir string) []string {
	t.Helper()
	entries, err := os.ReadDir(dir)
	must(t, err)
	var out []string
	for _, e := range entries {
		if e.IsDir() && strings.HasPrefix(e.Name(), "antes-de-restaurar-") {
			out = append(out, filepath.Join(dir, e.Name(), "chats.db"))
		}
	}
	return out
}

// damage altera una zona intermedia; la primera página queda intacta.
func damage(t testing.TB, path string) {
	t.Helper()
	f, err := os.OpenFile(path, os.O_RDWR, 0)
	must(t, err)
	defer f.Close()
	info, err := f.Stat()
	must(t, err)
	if info.Size() < 64<<10 {
		t.Fatal("base de prueba demasiado pequeña para dañarla")
	}
	_, err = f.WriteAt(make([]byte, 12<<10), info.Size()/2)
	must(t, err)
}

func generation(t testing.TB, dir string) string {
	t.Helper()
	b, err := os.ReadFile(genPath(dir))
	if os.IsNotExist(err) {
		return ""
	}
	must(t, err)
	return strings.TrimSpace(string(b))
}

// assertSafeError exige que el texto no lleve rutas ni material de clave.
func assertSafeError(t testing.TB, dir string, err error) {
	t.Helper()
	if err == nil {
		return
	}
	text := err.Error()
	forbidden := []string{dir, filepath.Dir(dir), os.TempDir(), "Datos de José", "chats.db", string(filepath.Separator)}
	for _, k := range []securedb.Key{master(), chatsKey(), otherMaster(), otherMaster().Derive("chats.db")} {
		forbidden = append(forbidden, string(k[:]), hex.EncodeToString(k[:8]))
	}
	for _, s := range forbidden {
		if s != "" && strings.Contains(text, s) {
			t.Errorf("el error revela %q", s)
		}
	}
}

func ensure(t testing.TB, dir string, h backup.Hooks) (bool, error) {
	t.Helper()
	made, err := backup.Ensure(context.Background(), dir, master(), h)
	assertSafeError(t, dir, err)
	return made, err
}

func restore(t testing.TB, dir string, h backup.Hooks) (bool, error) {
	t.Helper()
	restored, err := backup.Restore(context.Background(), dir, master(), h)
	assertSafeError(t, dir, err)
	return restored, err
}

func mustEnsure(t testing.TB, dir string) {
	t.Helper()
	made, err := ensure(t, dir, backup.Hooks{})
	must(t, err)
	if !made {
		t.Fatal("no se hizo la copia")
	}
}

// failAt devuelve un error en el paso indicado.
func failAt(step string, cut error) backup.Hooks {
	return backup.Hooks{Step: func(s string) error {
		if s == step {
			return cut
		}
		return nil
	}}
}
