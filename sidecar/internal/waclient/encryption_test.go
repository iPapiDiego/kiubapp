package waclient

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/store/sqlstore"
	"whatsapp-app/sidecar/internal/securedb"
)

const sessionMarker = "MARCA-SINTETICA-sesion-5d2e"

func masterKey() (k securedb.Key) {
	for i := range k {
		k[i] = byte(0x51 + i)
	}
	return k
}

// legacySession crea una session.db sin cifrar con un dispositivo sintético.
func legacySession(t *testing.T, dir string) {
	t.Helper()
	db, err := sql.Open("sqlite3", "file:"+filepath.Join(dir, "session.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if err := sqlstore.NewWithDB(db, "sqlite3", nil).Upgrade(context.Background()); err != nil {
		t.Fatal(err)
	}
	b := func(n int) []byte { return bytes.Repeat([]byte{7}, n) }
	if _, err := db.Exec(`INSERT INTO whatsmeow_device (jid,registration_id,noise_key,identity_key,signed_pre_key,signed_pre_key_id,
		signed_pre_key_sig,adv_key,adv_details,adv_account_sig,adv_account_sig_key,adv_device_sig,push_name)
		VALUES('34600000000:1@s.whatsapp.net',42,?,?,?,1,?,?,?,?,?,?,?)`, b(32), b(32), b(32), b(64), b(32), b(10), b(64), b(32), b(64), sessionMarker); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO whatsmeow_lid_map VALUES('lid-` + sessionMarker + `','34600000001')`); err != nil {
		t.Fatal(err)
	}
}

// legacyHistory crea una chats.db sin cifrar con un chat.
func legacyHistory(t *testing.T, dir string) {
	t.Helper()
	db, err := sql.Open("sqlite3", filepath.Join(dir, "chats.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	for _, q := range []string{
		`CREATE TABLE chats(jid TEXT PRIMARY KEY, data BLOB NOT NULL)`,
		`INSERT INTO chats VALUES('1@s.whatsapp.net',CAST('{"jid":"1@s.whatsapp.net","name":"` + sessionMarker + `","kind":"direct","last":null}' AS BLOB))`,
		`PRAGMA user_version=4`,
	} {
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
}

func openEncryptedClient(t *testing.T, dir string) *Client {
	t.Helper()
	c, err := OpenWithKey(dir, filepath.Join(dir, "media-cache"), masterKey(), func(string, any) {})
	if err != nil {
		t.Fatalf("OpenWithKey: %v", err)
	}
	return c
}

func assertSessionKept(t *testing.T, c *Client) {
	t.Helper()
	var name, lid string
	var registration int
	if err := c.db.QueryRow(`SELECT push_name,registration_id FROM whatsmeow_device`).Scan(&name, &registration); err != nil || name != sessionMarker || registration != 42 {
		t.Fatalf("se perdió la sesión: %q %d %v", name, registration, err)
	}
	if err := c.db.QueryRow(`SELECT lid FROM whatsmeow_lid_map WHERE pn='34600000001'`).Scan(&lid); err != nil || lid != "lid-"+sessionMarker {
		t.Fatalf("se perdió el mapa LID: %q %v", lid, err)
	}
}

func assertChatKept(t *testing.T, c *Client) {
	t.Helper()
	chat, err := c.chats.Get("1@s.whatsapp.net")
	if err != nil || chat.Name != sessionMarker {
		t.Fatalf("se perdió el chat: %+v %v", chat, err)
	}
}

func walkFiles(t *testing.T, dir string, visit func(path string, data []byte)) {
	t.Helper()
	err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		visit(p, b)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func assertNothingClear(t *testing.T, dir string) {
	t.Helper()
	walkFiles(t, dir, func(p string, b []byte) {
		if name := filepath.Base(p); strings.Contains(name, ".plain") || strings.Contains(name, ".encrypting") {
			t.Errorf("queda el resto %s", name)
		}
		for _, needle := range []string{sessionMarker, "SQLite format 3", "CREATE TABLE", "whatsmeow_"} {
			if bytes.Contains(b, []byte(needle)) {
				t.Errorf("%s contiene %q en claro", filepath.Base(p), needle)
			}
		}
	})
}

func hashes(t *testing.T, dir string) map[string][32]byte {
	t.Helper()
	out := map[string][32]byte{}
	walkFiles(t, dir, func(p string, b []byte) {
		if !strings.HasSuffix(p, "-shm") {
			out[p] = sha256.Sum256(b)
		}
	})
	return out
}

func TestOpenWithKeyMigratesSessionAndChats(t *testing.T) {
	dir := t.TempDir()
	legacySession(t, dir)
	legacyHistory(t, dir)
	c := openEncryptedClient(t, dir)
	assertSessionKept(t, c)
	assertChatKept(t, c)
	assertNothingClear(t, dir)
	c.Close()
	assertNothingClear(t, dir)
	for _, name := range []string{"session.db", "chats.db"} {
		db, err := securedb.Open(filepath.Join(dir, name), masterKey().Derive(name), securedb.Options{WAL: name == "chats.db"})
		if err != nil {
			t.Fatalf("%s no abre con su clave derivada: %v", name, err)
		}
		if err := db.Close(); err != nil {
			t.Fatal(err)
		}
	}

	stats := map[string]os.FileInfo{}
	for _, name := range []string{"session.db", "chats.db"} {
		info, err := os.Stat(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		stats[name] = info
	}
	again := openEncryptedClient(t, dir)
	defer again.Close()
	assertSessionKept(t, again)
	assertChatKept(t, again)
	for name, before := range stats {
		after, err := os.Stat(filepath.Join(dir, name))
		if err != nil || !os.SameFile(before, after) {
			t.Fatalf("%s se volvió a migrar (%v)", name, err)
		}
	}
}

func TestOpenWithWrongMasterKeyChangesNothing(t *testing.T) {
	dir := t.TempDir()
	legacySession(t, dir)
	legacyHistory(t, dir)
	openEncryptedClient(t, dir).Close()
	before := hashes(t, dir)
	other := masterKey()
	other[0] ^= 0xff
	c, err := OpenWithKey(dir, filepath.Join(dir, "media-cache"), other, func(string, any) {})
	if c != nil {
		c.Close()
	}
	if !errors.Is(err, securedb.ErrKey) {
		t.Fatalf("error = %v, se esperaba ErrKey", err)
	}
	if after := hashes(t, dir); fmt.Sprint(after) != fmt.Sprint(before) {
		t.Fatal("una clave equivocada cambió archivos")
	}
}

// chats.db dañada: session.db ya quedó migrada y el siguiente arranque termina.
func TestChatsFailureAfterSessionMigrationRecoversOnNextStart(t *testing.T) {
	dir := t.TempDir()
	legacySession(t, dir)
	chats := filepath.Join(dir, "chats.db")
	damaged := append([]byte("SQLite format 3\x00"), bytes.Repeat([]byte{0x5a}, 4096)...)
	if err := os.WriteFile(chats, damaged, 0600); err != nil {
		t.Fatal(err)
	}
	c, err := OpenWithKey(dir, filepath.Join(dir, "media-cache"), masterKey(), func(string, any) {})
	if c != nil {
		c.Close()
	}
	if err == nil {
		t.Fatal("una chats.db dañada no dio error")
	}
	if got, readErr := os.ReadFile(chats); readErr != nil || !bytes.Equal(got, damaged) {
		t.Fatalf("la chats.db que falló cambió o desapareció: %v", readErr)
	}
	head, readErr := os.ReadFile(filepath.Join(dir, "session.db"))
	if readErr != nil || len(head) == 0 || bytes.HasPrefix(head, []byte("SQLite format 3")) {
		t.Fatalf("session.db debía quedar cifrada antes de tocar chats.db (%v)", readErr)
	}
	if err := os.Remove(chats); err != nil {
		t.Fatal(err)
	}
	legacyHistory(t, dir)
	again := openEncryptedClient(t, dir)
	defer again.Close()
	assertSessionKept(t, again)
	assertChatKept(t, again)
	assertNothingClear(t, dir)
}

// Corte entre apartar el original de chats.db y activar la copia.
func TestInterruptedChatsMigrationRecoversOnNextStart(t *testing.T) {
	dir := t.TempDir()
	legacySession(t, dir)
	legacyHistory(t, dir)
	chats := filepath.Join(dir, "chats.db")
	if err := os.Rename(chats, chats+".plain"); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(chats+".encrypting", []byte("copia a medias"), 0600); err != nil {
		t.Fatal(err)
	}
	c := openEncryptedClient(t, dir)
	defer c.Close()
	assertSessionKept(t, c)
	assertChatKept(t, c)
	assertNothingClear(t, dir)
}

func TestLogoutLeavesNoDataNorMigrationLeftovers(t *testing.T) {
	dir := t.TempDir()
	legacySession(t, dir)
	legacyHistory(t, dir)
	c := openEncryptedClient(t, dir)
	t.Cleanup(c.Close)
	c.client = &fakeConnection{hasSession: true, logoutFn: func(context.Context) error { return nil }}
	var leftovers []string
	for _, base := range []string{"session.db", "chats.db"} {
		for _, suffix := range []string{".plain", ".plain-wal", ".plain-shm", ".plain-journal", ".encrypting", ".encrypting-wal", ".encrypting-journal"} {
			path := filepath.Join(dir, base+suffix)
			if err := os.WriteFile(path, []byte(sessionMarker), 0600); err != nil {
				t.Fatal(err)
			}
			leftovers = append(leftovers, path)
		}
	}
	if err := c.logout(time.Second); err != nil {
		t.Fatal(err)
	}
	for _, path := range leftovers {
		if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("cerrar sesión dejó %s", filepath.Base(path))
		}
	}
	for _, table := range []string{"whatsmeow_device", "whatsmeow_lid_map"} {
		var count int
		if err := c.db.QueryRow("SELECT count(*) FROM " + table).Scan(&count); err != nil || count != 0 {
			t.Errorf("%s conserva %d filas (%v)", table, count, err)
		}
	}
	if _, err := c.chats.Get("1@s.whatsapp.net"); err == nil {
		t.Error("cerrar sesión conservó el chat")
	}
	assertNothingClear(t, dir)
}
