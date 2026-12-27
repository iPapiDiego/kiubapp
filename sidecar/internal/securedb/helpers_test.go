package securedb_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"go.mau.fi/whatsmeow/store/sqlstore"
	"whatsapp-app/sidecar/internal/securedb"
)

// marker es una frase inventada que nunca debe quedar en claro en el disco.
const marker = "MARCA-EN-CLARO-7f3a91"

// stepNames son los pasos del contrato, en orden.
var stepNames = []string{"copy", "verify", "sync", "keep-original", "activate", "reopen", "remove-original"}

func testKey() (k securedb.Key) {
	for i := range k {
		k[i] = byte(0xA1 + i)
	}
	return k
}

func otherKey() (k securedb.Key) {
	for i := range k {
		k[i] = byte(0x31 + i)
	}
	return k
}

// workDir usa espacios, tildes y caracteres que rompen una URI mal escapada.
func workDir(t testing.TB) string {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "Datos de José – 100% #1 ¿ñ?")
	must(t, os.MkdirAll(dir, 0700))
	return dir
}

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

func exec(t testing.TB, db *sql.DB, query string, args ...any) {
	t.Helper()
	if _, err := db.Exec(query, args...); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
}

// openPlain abre una base sin cifrar con el controlador que registra securedb.
func openPlain(t testing.TB, path string) *sql.DB {
	t.Helper()
	uri := (&url.URL{Scheme: "file", Path: path}).String() + "?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)"
	db, err := sql.Open("sqlite3", uri)
	must(t, err)
	db.SetMaxOpenConns(1)
	return db
}

// Extracto del esquema real de internal/store; extra_sin_rowid es añadido.
const chatsSchema = `
CREATE TABLE app_metadata (key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE chats (jid TEXT PRIMARY KEY, data BLOB NOT NULL);
CREATE TABLE last_message (jid TEXT PRIMARY KEY REFERENCES chats(jid) ON DELETE CASCADE, id TEXT NOT NULL);
CREATE TABLE drafts (sequence INTEGER PRIMARY KEY AUTOINCREMENT, chat_jid TEXT NOT NULL UNIQUE, data BLOB NOT NULL);
CREATE TABLE chat_aliases(lid TEXT PRIMARY KEY, pn TEXT NOT NULL);
CREATE TABLE messages(chat_jid TEXT NOT NULL,id TEXT NOT NULL, timestamp INTEGER NOT NULL, client_id TEXT, data BLOB NOT NULL, PRIMARY KEY(chat_jid,id));
CREATE UNIQUE INDEX message_client_id ON messages(client_id) WHERE client_id IS NOT NULL AND client_id != '';
CREATE INDEX message_order ON messages(chat_jid,timestamp DESC,id DESC);
CREATE INDEX messages_pending ON messages(chat_jid,id) WHERE json_extract(data,'$.status')='pending';
CREATE TABLE message_receipts(chat_jid TEXT NOT NULL,message_id TEXT NOT NULL,user TEXT NOT NULL,delivered_at INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(chat_jid,message_id,user));
CREATE TRIGGER receipts_follow_delete AFTER DELETE ON messages BEGIN DELETE FROM message_receipts WHERE chat_jid=OLD.chat_jid AND message_id=OLD.id; END;
CREATE VIEW vista_mensajes AS SELECT chat_jid,count(*) AS n FROM messages GROUP BY chat_jid;
CREATE TABLE extra_sin_rowid(a TEXT, b INTEGER, c REAL, PRIMARY KEY(a,b)) WITHOUT ROWID;
`

func fillChats(t testing.TB, db *sql.DB, rows int) {
	t.Helper()
	exec(t, db, chatsSchema)
	exec(t, db, "PRAGMA user_version=5")
	exec(t, db, "INSERT INTO app_metadata VALUES('nota',?)", marker+" ñandú 😀 'comillas'")
	exec(t, db, "INSERT INTO chats VALUES('a@s',?),('b@s',?)", []byte(`{"name":"`+marker+`"}`), []byte{0, 1, 0, 255})
	exec(t, db, "INSERT INTO last_message VALUES('a@s','m1')")
	exec(t, db, "INSERT INTO drafts(chat_jid,data) VALUES('a@s',?),('b@s',?)", []byte(marker), []byte{})
	exec(t, db, "DELETE FROM drafts WHERE chat_jid='b@s'") // sqlite_sequence queda por delante
	exec(t, db, "INSERT INTO extra_sin_rowid VALUES('x',9223372036854775807,0.1),('y',-9223372036854775808,NULL)")
	tx, err := db.Begin()
	must(t, err)
	for i := 0; i < rows; i++ {
		_, err = tx.Exec("INSERT INTO messages VALUES('a@s',printf('m%d',?1),?1,NULL,CAST(json_object('text',?2,'status','pending') AS BLOB))", i, marker)
		must(t, err)
	}
	must(t, tx.Commit())
	exec(t, db, "INSERT INTO message_receipts VALUES('a@s','m1','u',7)")
}

// fillSession crea el esquema real de whatsmeow y filas sintéticas.
func fillSession(t testing.TB, db *sql.DB, rows int) {
	t.Helper()
	must(t, sqlstore.NewWithDB(db, "sqlite3", nil).Upgrade(context.Background()))
	b := func(n int) []byte { return bytes.Repeat([]byte{7}, n) }
	exec(t, db, `INSERT INTO whatsmeow_device (jid,registration_id,noise_key,identity_key,signed_pre_key,signed_pre_key_id,
		signed_pre_key_sig,adv_key,adv_details,adv_account_sig,adv_account_sig_key,adv_device_sig,push_name)
		VALUES('d@s',42,?,?,?,1,?,?,?,?,?,?,?)`, b(32), b(32), b(32), b(64), b(32), b(10), b(64), b(32), b(64), marker)
	for i := 0; i < rows; i++ {
		exec(t, db, "INSERT INTO whatsmeow_sessions VALUES('d@s',printf('c%d',?),?)", i, []byte(marker))
	}
	exec(t, db, "INSERT INTO whatsmeow_lid_map VALUES('lid1','pn1')")
	exec(t, db, "INSERT INTO whatsmeow_app_state_version VALUES('d@s','regular',3,?)", b(128))
	exec(t, db, "INSERT INTO whatsmeow_app_state_mutation_macs VALUES('d@s','regular',3,?,?)", b(32), b(32))
}

type oldBase struct {
	dir, path, want string
}

// newOld deja en un directorio nuevo una base de la 1.3.0 con filas que solo
// están en el -wal, como tras un cierre brusco.
func newOld(t testing.TB, name string, rows int) oldBase {
	t.Helper()
	source := filepath.Join(t.TempDir(), name)
	db := openPlain(t, source)
	defer db.Close()
	exec(t, db, "PRAGMA journal_mode=WAL")
	exec(t, db, "PRAGMA wal_autocheckpoint=0")
	fill := fillChats
	if name == "session.db" {
		fill = fillSession
	}
	fill(t, db, rows)
	dir := workDir(t)
	path := filepath.Join(dir, name)
	copyFile(t, source, path)
	copyFile(t, source+"-wal", path+"-wal")
	if info, err := os.Stat(path + "-wal"); err != nil || info.Size() == 0 {
		t.Fatal("la base de prueba no dejó un -wal pendiente")
	}
	return oldBase{dir: dir, path: path, want: snapshot(t, db)}
}

// newClosed es una base sin cifrar ya volcada, sin archivos auxiliares.
func newClosed(t testing.TB, rows int) oldBase {
	t.Helper()
	dir := workDir(t)
	path := filepath.Join(dir, "chats.db")
	db := openPlain(t, path)
	fillChats(t, db, rows)
	want := snapshot(t, db)
	must(t, db.Close())
	return oldBase{dir: dir, path: path, want: want}
}

func copyFile(t testing.TB, from, to string) {
	t.Helper()
	b, err := os.ReadFile(from)
	must(t, err)
	must(t, os.WriteFile(to, b, 0600))
}

func queryStrings(db *sql.DB, query string) ([]string, error) {
	rows, err := db.Query(query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var s sql.NullString
		if err = rows.Scan(&s); err != nil {
			return nil, err
		}
		out = append(out, s.String)
	}
	return out, rows.Err()
}

// dump resume esquema, user_version, conteos y todas las filas con su tipo.
func dump(db *sql.DB) (string, error) {
	var out []string
	for _, q := range []string{
		"PRAGMA user_version",
		"SELECT type||' '||name||' '||tbl_name||' '||ifnull(sql,'') FROM sqlite_master ORDER BY type,name",
	} {
		lines, err := queryStrings(db, q)
		if err != nil {
			return "", err
		}
		out = append(out, lines...)
	}
	tables, err := queryStrings(db, "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
	if err != nil {
		return "", err
	}
	for _, table := range tables {
		cols, err := queryStrings(db, "SELECT name FROM pragma_table_info('"+table+"')")
		if err != nil {
			return "", err
		}
		expr := `quote("` + strings.Join(cols, `")||'|'||quote("`) + `")`
		lines, err := queryStrings(db, "SELECT "+expr+" FROM \""+table+"\" ORDER BY 1")
		if err != nil {
			return "", err
		}
		out = append(out, "== "+table)
		out = append(out, lines...)
	}
	return strings.Join(out, "\n"), nil
}

func snapshot(t testing.TB, db *sql.DB) string {
	t.Helper()
	s, err := dump(db)
	must(t, err)
	return s
}

func healthy(db *sql.DB) error {
	got, err := queryStrings(db, "PRAGMA integrity_check")
	if err != nil {
		return err
	}
	if len(got) != 1 || got[0] != "ok" {
		return errors.New("integrity_check: " + strings.Join(got, "; "))
	}
	bad, err := queryStrings(db, "SELECT \"table\" FROM pragma_foreign_key_check")
	if err == nil && len(bad) > 0 {
		err = errors.New("foreign_key_check: " + strings.Join(bad, ","))
	}
	return err
}

// clone copia la base y su -wal para inspeccionarlos sin alterar los originales.
func clone(t testing.TB, path string) string {
	t.Helper()
	to := filepath.Join(t.TempDir(), "copia.db")
	copyFile(t, path, to)
	for _, suffix := range []string{"-wal", "-journal"} {
		if exists(path + suffix) {
			copyFile(t, path+suffix, to+suffix)
		}
	}
	return to
}

// plainHas indica si path es una base sin cifrar, sana y con el contenido dado.
func plainHas(t testing.TB, path, want string) bool {
	t.Helper()
	if !exists(path) {
		return false
	}
	db := openPlain(t, clone(t, path))
	defer db.Close()
	got, err := dump(db)
	return err == nil && got == want && healthy(db) == nil
}

func encryptedDump(t testing.TB, path string, key securedb.Key) string {
	t.Helper()
	db, err := securedb.Open(clone(t, path), key, securedb.Options{})
	must(t, err)
	defer db.Close()
	must(t, healthy(db))
	return snapshot(t, db)
}

// files devuelve el hash de cada archivo; -shm es un índice volátil y se omite
// cuando hay un -wal pendiente.
func files(t testing.TB, dir string, skipShm bool) map[string][32]byte {
	t.Helper()
	out := map[string][32]byte{}
	must(t, filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || (skipShm && strings.HasSuffix(p, "-shm")) {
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

func assertNoClearText(t testing.TB, dir string) {
	t.Helper()
	must(t, filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := os.ReadFile(p)
		for _, needle := range []string{marker, "SQLite format 3", "CREATE TABLE", "last_message", "whatsmeow_"} {
			if bytes.Contains(b, []byte(needle)) {
				t.Errorf("%s contiene %q en claro", filepath.Base(p), needle)
			}
		}
		return err
	}))
}

// assertMigrated comprueba el estado final: cifrada, completa y sin restos.
func assertMigrated(t testing.TB, base oldBase, key securedb.Key) {
	t.Helper()
	for _, suffix := range []string{".plain", ".encrypting"} {
		for _, aux := range []string{"", "-wal", "-shm", "-journal"} {
			if exists(base.path + suffix + aux) {
				t.Errorf("queda un resto %s%s", suffix, aux)
			}
		}
	}
	assertNoClearText(t, base.dir)
	if got := encryptedDump(t, base.path, key); got != base.want {
		t.Errorf("el contenido cambió:\n--- antes\n%.2000s\n--- después\n%.2000s", base.want, got)
	}
}
