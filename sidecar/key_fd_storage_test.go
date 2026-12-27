package main

// Migración, errores de almacén y atajos sin clave; el arnés está en key_fd_test.go.

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/store/sqlstore"
)

// writeLegacy deja bases sin cifrar y sin dispositivo vinculado: sin red.
func writeLegacy(t *testing.T, d dirs) {
	t.Helper()
	if err := os.MkdirAll(d.data, 0700); err != nil {
		t.Fatal(err)
	}
	open := func(name string) *sql.DB {
		db, err := sql.Open("sqlite3", "file:"+filepath.Join(d.data, name)+"?_pragma=foreign_keys(1)")
		if err != nil {
			t.Fatal(err)
		}
		db.SetMaxOpenConns(1)
		return db
	}
	session := open("session.db")
	defer session.Close()
	if err := sqlstore.NewWithDB(session, "sqlite3", nil).Upgrade(context.Background()); err != nil {
		t.Fatal(err)
	}
	if _, err := session.Exec(`INSERT INTO whatsmeow_lid_map VALUES(?, '34600000001')`, procMarker); err != nil {
		t.Fatal(err)
	}
	chats := open("chats.db")
	defer chats.Close()
	for _, q := range []string{
		`CREATE TABLE chats(jid TEXT PRIMARY KEY, data BLOB NOT NULL)`,
		`INSERT INTO chats VALUES('1@s.whatsapp.net',CAST('{"jid":"1@s.whatsapp.net","name":"` + procMarker + `","kind":"direct","last":null}' AS BLOB))`,
		`PRAGMA user_version=4`,
	} {
		if _, err := chats.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
}

func assertReady(t *testing.T, result procResult, want ...storageEvent) {
	t.Helper()
	if result.code != 0 {
		t.Errorf("código de salida = %d: %s", result.code, result.stderr)
	}
	if events := storageEvents(t, result.stdout); !slices.Equal(events, want) {
		t.Errorf("eventos = %+v, se esperaba %+v", events, want)
	}
	if !bytes.Contains(result.stdout, []byte(`"id":"estado","ok":true`)) {
		t.Errorf("status no respondió: %s", result.stdout)
	}
}

func TestSidecarWithValidKeyReportsReadyAndAnswersStatus(t *testing.T) {
	d := newDirs(t)
	assertReady(t, runWithKey(t, d, procKey()), storageEvent{Phase: "ready"})
	assertDiskClean(t, d)
	assertReady(t, runWithKey(t, d, procKey()), storageEvent{Phase: "ready"})
}

func TestSidecarMigratesLegacyDataOnce(t *testing.T) {
	d := newDirs(t)
	writeLegacy(t, d)
	first := runWithKey(t, d, procKey())
	assertReady(t, first, storageEvent{Phase: "migrating"}, storageEvent{Phase: "ready"})
	if !bytes.Contains(first.stdout, []byte(`"history_chats":1`)) {
		t.Errorf("se perdió el chat: %s", first.stdout)
	}
	assertDiskClean(t, d)
	second := runWithKey(t, d, procKey())
	assertReady(t, second, storageEvent{Phase: "ready"})
	if !bytes.Contains(second.stdout, []byte(`"history_chats":1`)) {
		t.Errorf("se perdió el chat al reabrir: %s", second.stdout)
	}
}

// snapshot omite -shm, un índice volátil.
func snapshot(t *testing.T, d dirs) string {
	t.Helper()
	var out []string
	for name, data := range filesUnder(t, d.data) {
		if !strings.HasSuffix(name, "-shm") {
			out = append(out, fmt.Sprintf("%s %x", name, sha256.Sum256(data)))
		}
	}
	slices.Sort(out)
	return strings.Join(out, "\n")
}

func assertStorageError(t *testing.T, result procResult, d dirs, code string) {
	t.Helper()
	if result.code != 1 {
		t.Errorf("código de salida = %d, se esperaba 1", result.code)
	}
	events := storageEvents(t, result.stdout)
	if len(events) == 0 || events[len(events)-1] != (storageEvent{"error", code}) || slices.Contains(events, storageEvent{Phase: "ready"}) {
		t.Errorf("eventos = %+v, se esperaba terminar en error/%s", events, code)
	}
	// Ni rutas ni SQL hacia fuera.
	for _, output := range [][]byte{result.stdout, result.stderr} {
		for _, needle := range []string{d.root, "SELECT ", "PRAGMA ", ".db"} {
			if bytes.Contains(output, []byte(needle)) {
				t.Errorf("la salida contiene %q: %s", needle, output)
			}
		}
	}
}

func TestSidecarWrongKeyChangesNoFile(t *testing.T) {
	d := newDirs(t)
	writeLegacy(t, d)
	assertReady(t, runWithKey(t, d, procKey()), storageEvent{Phase: "migrating"}, storageEvent{Phase: "ready"})
	before := snapshot(t, d)
	wrong := procKey()
	wrong[0] ^= 0xff
	assertStorageError(t, runWithKey(t, d, wrong), d, "key")
	if after := snapshot(t, d); after != before {
		t.Errorf("cambiaron los archivos:\n%s\n---\n%s", before, after)
	}
}

func TestSidecarReportsDamagedAndConflictingBases(t *testing.T) {
	damaged := append([]byte("SQLite format 3\x00"), bytes.Repeat([]byte{0x5a}, 4096)...)
	t.Run("dañada", func(t *testing.T) {
		d := newDirs(t)
		writeLegacy(t, d)
		if err := os.WriteFile(filepath.Join(d.data, "session.db"), damaged, 0600); err != nil {
			t.Fatal(err)
		}
		before := snapshot(t, d)
		assertStorageError(t, runWithKey(t, d, procKey()), d, "corrupt")
		if after := snapshot(t, d); after != before {
			t.Errorf("cambiaron los archivos:\n%s\n---\n%s", before, after)
		}
	})
	t.Run("dos originales", func(t *testing.T) {
		d := newDirs(t)
		writeLegacy(t, d)
		path := filepath.Join(d.data, "session.db")
		original, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(path+".plain", original, 0600); err != nil {
			t.Fatal(err)
		}
		before := snapshot(t, d)
		assertStorageError(t, runWithKey(t, d, procKey()), d, "conflict")
		if after := snapshot(t, d); after != before {
			t.Errorf("cambiaron los archivos:\n%s\n---\n%s", before, after)
		}
	})
}

// Fuera de go test, los atajos sin clave no abren ni crean nada.
func TestKeylessOpenIsRefusedOutsideTests(t *testing.T) {
	work := t.TempDir()
	source := filepath.Join(work, "main.go")
	if err := os.WriteFile(source, []byte(`package main

import (
	"errors"
	"fmt"
	"os"

	"whatsapp-app/sidecar/internal/securedb"
	"whatsapp-app/sidecar/internal/store"
	"whatsapp-app/sidecar/internal/waclient"
)

func main() {
	s, err := store.Open(os.Args[1])
	fmt.Println("store", s == nil, errors.Is(err, securedb.ErrKey))
	c, err := waclient.Open(os.Args[2], func(string, any) {})
	fmt.Println("waclient", c == nil, errors.Is(err, securedb.ErrKey))
}
`), 0600); err != nil {
		t.Fatal(err)
	}
	here, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	// El paquete de sondeo solo existe en el overlay: no se escribe en el repositorio.
	overlay, err := json.Marshal(map[string]map[string]string{"Replace": {filepath.Join(here, "internal", "zzprobe", "main.go"): source}})
	if err != nil {
		t.Fatal(err)
	}
	overlayPath, binary := filepath.Join(work, "overlay.json"), filepath.Join(work, "probe")
	if err = os.WriteFile(overlayPath, overlay, 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 55*time.Second)
	defer cancel()
	if out, err := exec.CommandContext(ctx, "go", "build", "-overlay", overlayPath, "-o", binary, "./internal/zzprobe").CombinedOutput(); err != nil {
		t.Fatalf("go build: %v\n%s", err, out)
	}
	first, second := filepath.Join(work, "uno"), filepath.Join(work, "dos")
	if err = os.MkdirAll(first, 0700); err != nil {
		t.Fatal(err)
	}
	out, err := exec.CommandContext(ctx, binary, first, second).CombinedOutput()
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	if string(out) != "store true true\nwaclient true true\n" {
		t.Errorf("salida = %q", out)
	}
	for _, dir := range []string{first, second} {
		if _, err := os.Stat(dir); err == nil {
			for name := range filesUnder(t, dir) {
				t.Errorf("sin clave se creó %s", name)
			}
		}
	}
}
