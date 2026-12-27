package store

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"whatsapp-app/sidecar/internal/securedb"
)

// encMarker es un texto inventado que no debe quedar en claro en ningún archivo.
const encMarker = "MARCA-SINTETICA-chats-91c4"

func encKey(seed byte) (k securedb.Key) {
	for i := range k {
		k[i] = seed + byte(i)
	}
	return k
}

// legacyChats crea una chats.db sin cifrar como la de una versión anterior.
func legacyChats(t *testing.T, dir string, rows int) {
	t.Helper()
	raw, err := sql.Open("sqlite3", filepath.Join(dir, "chats.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	raw.SetMaxOpenConns(1)
	run := func(query string, args ...any) {
		t.Helper()
		if _, err := raw.Exec(query, args...); err != nil {
			t.Fatalf("%s: %v", query, err)
		}
	}
	run(`CREATE TABLE chats(jid TEXT PRIMARY KEY, data BLOB NOT NULL)`)
	run(`CREATE TABLE last_message(jid TEXT PRIMARY KEY REFERENCES chats(jid) ON DELETE CASCADE, id TEXT NOT NULL)`)
	run(`CREATE TABLE messages(chat_jid TEXT NOT NULL,id TEXT NOT NULL, timestamp INTEGER NOT NULL, client_id TEXT, data BLOB NOT NULL, PRIMARY KEY(chat_jid,id))`)
	const jid = "1@s.whatsapp.net"
	chat, _ := json.Marshal(Chat{JID: jid, Name: encMarker, Kind: "direct", Last: &Last{Preview: encMarker, Timestamp: int64(rows), ID: fmt.Sprintf("m%d", rows)}})
	run(`INSERT INTO chats VALUES(?,?)`, jid, chat)
	run(`INSERT INTO last_message VALUES(?,?)`, jid, fmt.Sprintf("m%d", rows))
	for i := 1; i <= rows; i++ {
		text := fmt.Sprintf("%s %d", encMarker, i)
		data, _ := json.Marshal(Message{ID: fmt.Sprintf("m%d", i), ChatJID: jid, Kind: "text", Text: &text, Timestamp: int64(i)})
		run(`INSERT INTO messages VALUES(?,?,?,?,?)`, jid, fmt.Sprintf("m%d", i), i, "", data)
	}
	run(`PRAGMA user_version=4`)
}

func assertHistory(t *testing.T, s *Store, rows int) {
	t.Helper()
	chat, err := s.Get("1@s.whatsapp.net")
	if err != nil || chat.Name != encMarker || chat.Last == nil {
		t.Fatalf("se perdió el chat: %+v, %v", chat, err)
	}
	var count int
	if err := s.db.QueryRow(`SELECT count(*) FROM messages`).Scan(&count); err != nil || count != rows {
		t.Fatalf("mensajes = %d, se esperaban %d (%v)", count, rows, err)
	}
	for i := 1; i <= rows; i++ {
		var data []byte
		if err := s.db.QueryRow(`SELECT data FROM messages WHERE id=?`, fmt.Sprintf("m%d", i)).Scan(&data); err != nil {
			t.Fatalf("falta m%d: %v", i, err)
		}
		if !bytes.Contains(data, []byte(fmt.Sprintf("%s %d\"", encMarker, i))) {
			t.Fatalf("m%d cambió: %s", i, data)
		}
	}
}

// snapshotDir resume cada archivo; -shm es un índice volátil.
func snapshotDir(t *testing.T, dir string) map[string][32]byte {
	t.Helper()
	out := map[string][32]byte{}
	err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasSuffix(p, "-shm") {
			return err
		}
		b, err := os.ReadFile(p)
		out[strings.TrimPrefix(p, dir)] = sha256.Sum256(b)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func assertNoPlain(t *testing.T, dir string) {
	t.Helper()
	err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		if strings.Contains(d.Name(), ".plain") || strings.Contains(d.Name(), ".encrypting") {
			t.Errorf("queda el resto %s", d.Name())
		}
		b, err := os.ReadFile(p)
		for _, needle := range []string{encMarker, "SQLite format 3", "CREATE TABLE", "last_message"} {
			if bytes.Contains(b, []byte(needle)) {
				t.Errorf("%s contiene %q en claro", d.Name(), needle)
			}
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
}

func openEncrypted(t *testing.T, dir string, key securedb.Key) *Store {
	t.Helper()
	s, err := OpenWithKey(dir, key)
	if err != nil {
		t.Fatalf("OpenWithKey: %v", err)
	}
	return s
}

func TestOpenWithKeyMigratesLegacyChatsAndLeavesNoPlainText(t *testing.T) {
	dir := t.TempDir()
	legacyChats(t, dir, 50)
	s := openEncrypted(t, dir, encKey(1))
	assertHistory(t, s, 50)
	assertNoPlain(t, dir) // con la base abierta, incluido el -wal
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	assertNoPlain(t, dir)

	// La clave de chats.db es la derivada, no la maestra.
	db, err := securedb.Open(filepath.Join(dir, "chats.db"), encKey(1).Derive("chats.db"), securedb.Options{WAL: true})
	if err != nil {
		t.Fatalf("chats.db no abre con master.Derive(\"chats.db\"): %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestOpenWithKeyDoesNotMigrateTwice(t *testing.T) {
	dir := t.TempDir()
	legacyChats(t, dir, 10)
	if err := openEncrypted(t, dir, encKey(1)).Close(); err != nil {
		t.Fatal(err)
	}
	before, err := os.Stat(filepath.Join(dir, "chats.db"))
	if err != nil {
		t.Fatal(err)
	}
	s := openEncrypted(t, dir, encKey(1))
	defer s.Close()
	after, err := os.Stat(filepath.Join(dir, "chats.db"))
	if err != nil {
		t.Fatal(err)
	}
	// Una copia nueva sustituiría el archivo por otro.
	if !os.SameFile(before, after) {
		t.Fatal("la segunda apertura volvió a migrar")
	}
	assertHistory(t, s, 10)
}

func TestOpenWithWrongKeyReturnsErrKeyWithoutTouchingFiles(t *testing.T) {
	dir := t.TempDir()
	legacyChats(t, dir, 10)
	if err := openEncrypted(t, dir, encKey(1)).Close(); err != nil {
		t.Fatal(err)
	}
	before := snapshotDir(t, dir)
	for name, key := range map[string]securedb.Key{"otra": encKey(99), "ceros": {}} {
		s, err := OpenWithKey(dir, key)
		if s != nil {
			s.Close()
		}
		if !errors.Is(err, securedb.ErrKey) {
			t.Fatalf("clave %s: %v, se esperaba ErrKey", name, err)
		}
		if after := snapshotDir(t, dir); fmt.Sprint(after) != fmt.Sprint(before) {
			t.Fatalf("clave %s: cambiaron los archivos", name)
		}
	}
	s := openEncrypted(t, dir, encKey(1))
	defer s.Close()
	assertHistory(t, s, 10)
}

func TestOpenWithKeyOnEmptyDirCreatesOnlyAnEncryptedBase(t *testing.T) {
	dir := t.TempDir()
	s := openEncrypted(t, dir, encKey(1))
	text := encMarker
	if err := s.PutMessage(Message{ID: "n1", ChatJID: "1@s.whatsapp.net", Kind: "text", Text: &text, Timestamp: 1}); err != nil {
		t.Fatal(err)
	}
	assertNoPlain(t, dir)
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	assertNoPlain(t, dir)
}

func TestEncryptedStoreAllowsSimultaneousWritesAndReads(t *testing.T) {
	dir := t.TempDir()
	s := openEncrypted(t, dir, encKey(1))
	defer s.Close()
	const chat, total, readers = "1@s.whatsapp.net", 200, 4
	done := make(chan struct{})
	var wg sync.WaitGroup
	for range readers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				select {
				case <-done:
					return
				default:
				}
				if _, err := s.ListMessages(chat, 50, nil); err != nil {
					t.Errorf("lectura durante escritura: %v", err)
					return
				}
			}
		}()
	}
	for i := range total {
		text := encMarker
		if err := s.PutMessage(Message{ID: fmt.Sprintf("m%d", i), ChatJID: chat, Kind: "text", Text: &text, Timestamp: int64(i + 1)}); err != nil {
			t.Errorf("escritura %d: %v", i, err)
			break
		}
	}
	close(done)
	wg.Wait()
	var count int
	if err := s.db.QueryRow(`SELECT count(*) FROM messages`).Scan(&count); err != nil || count != total {
		t.Fatalf("mensajes = %d, %v", count, err)
	}
	assertNoPlain(t, dir)
}
