package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/backup"
	"whatsapp-app/sidecar/internal/securedb"
)

type startupEvent struct {
	Phase, Code, Restore string
}

func parseStartupEvents(t *testing.T, stdout []byte) []startupEvent {
	t.Helper()
	var out []startupEvent
	for line := range bytes.Lines(stdout) {
		var message struct {
			Event string         `json:"event"`
			Data  map[string]any `json:"data"`
		}
		if json.Unmarshal(line, &message) != nil || message.Event != "storage_state" {
			continue
		}
		for field := range message.Data {
			if field != "phase" && field != "code" && field != "restore" {
				t.Errorf("storage_state lleva el campo %q", field)
			}
		}
		phase, _ := message.Data["phase"].(string)
		code, _ := message.Data["code"].(string)
		restore, _ := message.Data["restore"].(string)
		out = append(out, startupEvent{phase, code, restore})
	}
	return out
}

func runStartup(t *testing.T, d dirs, key securedb.Key) (procResult, []startupEvent) {
	t.Helper()
	p := startSidecar(t, d, keyPipe(t, key[:], true), "--key-fd", "3")
	_, _ = io.WriteString(p.stdin, `{"v":1,"id":"estado","cmd":"status","args":{}}`+"\n")
	timeout := time.After(20 * time.Second)
	for answered := false; !answered; {
		select {
		case line, open := <-p.lines:
			if !open {
				result := p.finish(t, true)
				return result, parseStartupEvents(t, result.stdout)
			}
			p.stdout.Write(line)
			p.stdout.WriteByte('\n')
			var reply struct {
				ID string `json:"id"`
				OK bool   `json:"ok"`
			}
			answered = json.Unmarshal(line, &reply) == nil && reply.ID == "estado" && reply.OK
		case <-timeout:
			t.Fatal("status no respondió")
		}
	}
	_, _ = io.WriteString(p.stdin, `{"v":1,"id":"fin","cmd":"shutdown","args":{}}`+"\n")
	result := p.finish(t, true)
	return result, parseStartupEvents(t, result.stdout)
}

func openKeyBase(t *testing.T, path string, key securedb.Key) *sql.DB {
	t.Helper()
	db, err := securedb.Open(path, key, securedb.Options{ReadOnly: true, MaxConns: 1})
	if err != nil {
		t.Fatal(err)
	}
	return db
}

func prepareFreshDir(t *testing.T) dirs {
	t.Helper()
	d := newDirs(t)
	result, events := runStartup(t, d, procKey())
	if result.code != 0 || !slices.Equal(events, []startupEvent{{Phase: "ready"}}) {
		t.Fatalf("arranque inicial: código=%d eventos=%+v", result.code, events)
	}
	return d
}

func TestStartupRestoresBeforeOpeningAndReportsDone(t *testing.T) {
	d := prepareFreshDir(t)
	base := filepath.Join(d.data, "chats.db")
	if err := os.WriteFile(filepath.Join(d.data, "data-generation"), []byte("1"), 0600); err != nil {
		t.Fatal(err)
	}
	mustBackup := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	_, err := backup.Ensure(context.Background(), d.data, procKey(), backup.Hooks{})
	mustBackup(err)
	key := procKey().Derive("chats.db")
	db, err := securedb.Open(base, key, securedb.Options{WAL: true, MaxConns: 1})
	mustBackup(err)
	if _, err = db.Exec(`INSERT OR REPLACE INTO app_metadata(key,value) VALUES('prueba-restauracion','nuevo')`); err != nil {
		t.Fatal(err)
	}
	mustBackup(db.Close())
	mustBackup(backup.RequestRestore(d.data))
	result, events := runStartup(t, d, procKey())
	if result.code != 0 {
		t.Fatalf("arranque: código=%d %s", result.code, result.stderr)
	}
	want := []startupEvent{{Phase: "migrating"}, {Phase: "ready", Restore: "done"}}
	if !slices.Equal(events, want) {
		t.Fatalf("eventos = %+v, se esperaba %+v", events, want)
	}
	if _, err := os.Lstat(filepath.Join(d.data, "copia", "restaurar")); !os.IsNotExist(err) {
		t.Error("la petición de restauración sigue")
	}
	if _, err := os.Lstat(filepath.Join(d.data, "copia", "chats.db")); err != nil {
		t.Error("la copia no se conservó")
	}
	db = openKeyBase(t, base, key)
	defer db.Close()
	var count int
	if err := db.QueryRow(`SELECT count(*) FROM app_metadata WHERE key='prueba-restauracion'`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("la base no se restauró: %d %v", count, err)
	}
	entries, err := os.ReadDir(d.data)
	mustBackup(err)
	aside := 0
	for _, entry := range entries {
		if entry.IsDir() && strings.HasPrefix(entry.Name(), "antes-de-restaurar-") {
			aside++
		}
	}
	if aside != 1 {
		t.Errorf("carpetas apartadas: %d", aside)
	}
}

func TestStartupMigratesPlaintextBeforeMakingCopy(t *testing.T) {
	d := newDirs(t)
	if err := os.MkdirAll(d.data, 0700); err != nil {
		t.Fatal(err)
	}
	base := filepath.Join(d.data, "chats.db")
	db, err := sql.Open("sqlite3", base)
	if err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{
		`CREATE TABLE chats(jid TEXT PRIMARY KEY, data BLOB NOT NULL)`,
		`INSERT INTO chats VALUES('1@s.whatsapp.net',CAST('{"jid":"1@s.whatsapp.net","name":"sintetico","kind":"direct","last":null}' AS BLOB))`,
		`PRAGMA user_version=4`,
	} {
		if _, err = db.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
	result, events := runStartup(t, d, procKey())
	if result.code != 0 {
		t.Fatalf("arranque: código=%d %s", result.code, result.stderr)
	}
	want := []startupEvent{{Phase: "migrating"}, {Phase: "ready"}}
	if !slices.Equal(events, want) {
		t.Fatalf("eventos = %+v, se esperaba %+v", events, want)
	}
	gen, err := os.ReadFile(filepath.Join(d.data, "data-generation"))
	if err != nil || strings.TrimSpace(string(gen)) != "2" {
		t.Fatalf("generación = %q, %v", gen, err)
	}
	copyPath := filepath.Join(d.data, "copia", "chats.db")
	key := procKey().Derive("chats.db")
	copyDB := openKeyBase(t, copyPath, key)
	var chats int
	if err := copyDB.QueryRow("SELECT count(*) FROM chats").Scan(&chats); err != nil || chats != 1 {
		copyDB.Close()
		t.Fatalf("la copia no salió de la base ya migrada: %d %v", chats, err)
	}
	_ = copyDB.Close()
	baseDB := openKeyBase(t, base, key)
	var epoch string
	if err := baseDB.QueryRow(`SELECT value FROM app_metadata WHERE key='account_epoch'`).Scan(&epoch); err != nil || epoch == "" {
		baseDB.Close()
		t.Fatalf("no se creó la época: %q %v", epoch, err)
	}
	_ = baseDB.Close()
	account, err := os.ReadFile(filepath.Join(d.data, "cuenta-actual"))
	if err != nil || strings.TrimSpace(string(account)) != epoch {
		t.Fatalf("cuenta-actual = %q, se esperaba %q (%v)", account, epoch, err)
	}
}

func TestStartupReportsBackupFailedWithoutTouchingOldCopy(t *testing.T) {
	d := prepareFreshDir(t)
	base := filepath.Join(d.data, "chats.db")
	key := procKey().Derive("chats.db")
	db, err := securedb.Open(base, key, securedb.Options{WAL: true, MaxConns: 1})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(`CREATE TABLE relleno(x BLOB); INSERT INTO relleno VALUES(randomblob(65536))`); err != nil {
		t.Fatal(err)
	}
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(d.data, "data-generation"), []byte("1"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = backup.Ensure(context.Background(), d.data, procKey(), backup.Hooks{}); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(d.data, "data-generation"), []byte("1"), 0600); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(filepath.Join(d.data, "copia", "chats.db"))
	if err != nil {
		t.Fatal(err)
	}
	f, err := os.OpenFile(base, os.O_RDWR, 0)
	if err != nil {
		t.Fatal(err)
	}
	info, err := f.Stat()
	if err != nil {
		f.Close()
		t.Fatal(err)
	}
	_, err = f.WriteAt(make([]byte, 4096), info.Size()/2)
	f.Close()
	if err != nil {
		t.Fatal(err)
	}
	result, events := runStartup(t, d, procKey())
	if result.code != 1 {
		t.Fatalf("código = %d, se esperaba 1", result.code)
	}
	if len(events) == 0 || events[len(events)-1] != (startupEvent{Phase: "error", Code: "backup_failed"}) {
		t.Fatalf("eventos = %+v", events)
	}
	if slices.Contains(events, startupEvent{Phase: "ready"}) {
		t.Fatal("se anunció ready con la copia fallida")
	}
	after, err := os.ReadFile(filepath.Join(d.data, "copia", "chats.db"))
	if err != nil || sha256.Sum256(after) != sha256.Sum256(before) {
		t.Fatal("la copia anterior cambió")
	}
}

func TestStartupReportsRestoreFailedForOtherAccount(t *testing.T) {
	d := prepareFreshDir(t)
	base := filepath.Join(d.data, "chats.db")
	if err := os.WriteFile(filepath.Join(d.data, "data-generation"), []byte("1"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := backup.Ensure(context.Background(), d.data, procKey(), backup.Hooks{}); err != nil {
		t.Fatal(err)
	}
	key := procKey().Derive("chats.db")
	db, err := securedb.Open(base, key, securedb.Options{WAL: true, MaxConns: 1})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(`UPDATE app_metadata SET value='cuenta-distinta' WHERE key='account_epoch'`); err != nil {
		t.Fatal(err)
	}
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
	if err = backup.RequestRestore(d.data); err != nil {
		t.Fatal(err)
	}
	result, events := runStartup(t, d, procKey())
	if result.code != 0 {
		t.Fatalf("código = %d: %s", result.code, result.stderr)
	}
	want := []startupEvent{{Phase: "ready", Restore: "failed"}}
	if !slices.Equal(events, want) {
		t.Fatalf("eventos = %+v, se esperaba %+v", events, want)
	}
	if _, err := os.Lstat(filepath.Join(d.data, "copia", "restaurar")); !os.IsNotExist(err) {
		t.Error("la petición sigue tras rechazar la restauración")
	}
	db = openKeyBase(t, base, key)
	defer db.Close()
	var epoch string
	if err := db.QueryRow(`SELECT value FROM app_metadata WHERE key='account_epoch'`).Scan(&epoch); err != nil || epoch != "cuenta-distinta" {
		t.Fatalf("la base actual cambió: %q %v", epoch, err)
	}
}

func TestStorageErrorCodeMapsBackupFailure(t *testing.T) {
	if got := storageErrorCode(backup.ErrBackup); got != "backup_failed" {
		t.Errorf("backup.ErrBackup -> %q", got)
	}
	if got := storageErrorCode(securedb.ErrNoSpace); got != "no_space" {
		t.Errorf("ErrNoSpace -> %q", got)
	}
}
