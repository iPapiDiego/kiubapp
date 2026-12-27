package waclient

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/store"
)

func loggedInClient(t *testing.T, dir string) *Client {
	t.Helper()
	legacySession(t, dir)
	legacyHistory(t, dir)
	c := openEncryptedClient(t, dir)
	t.Cleanup(c.Close)
	c.client = &fakeConnection{hasSession: true, logoutFn: func(context.Context) error { return nil }}
	return c
}

var migrationLeftovers = []string{
	"session.db.plain", "session.db.plain-wal", "session.db.encrypting", "session.db.encrypting-journal",
	"chats.db.plain", "chats.db.plain-shm", "chats.db.encrypting", "chats.db.encrypting-wal",
}

// M2: los restos .plain y .encrypting se borran antes de la parte lenta. La parte
// lenta (chats.Clear) se hace fallar cerrando su base: los restos ya no deben estar.
func TestLogoutRemovesLeftoversBeforeTheSlowPart(t *testing.T) {
	dir := t.TempDir()
	c := loggedInClient(t, dir)
	for _, name := range migrationLeftovers {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(sessionMarker), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := c.chats.Close(); err != nil {
		t.Fatal(err)
	}
	if err := c.logout(time.Second); !errors.Is(err, ErrLocalDelete) {
		t.Fatalf("error = %v; la prueba necesita que falle el borrado de chats", err)
	}
	for _, name := range migrationLeftovers {
		if _, err := os.Lstat(filepath.Join(dir, name)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("queda %s aunque el cierre se cortó después", name)
		}
	}
}

// M3: cerrar sesión borra las carpetas apartadas sin-clave-*, y solo esas.
func TestLogoutRemovesSetAsideFolders(t *testing.T) {
	dir := t.TempDir()
	c := loggedInClient(t, dir)
	aside := []string{"sin-clave-20260101T000000Z", "sin-clave-20261226T201500Z"}
	for _, name := range append([]string{"ajena"}, aside...) {
		if err := os.MkdirAll(filepath.Join(dir, name), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, name, "chats.db"), []byte("sintetico"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := c.logout(time.Second); err != nil {
		t.Fatal(err)
	}
	for _, name := range aside {
		if _, err := os.Lstat(filepath.Join(dir, name)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("cerrar sesión conservó %s", name)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "ajena", "chats.db")); err != nil {
		t.Errorf("cerrar sesión tocó una carpeta ajena: %v", err)
	}
}

// Hueco: volver a vincular tras cerrar sesión conserva y reabre las dos bases.
func TestRelinkAfterLogoutKeepsAndReopensDatabases(t *testing.T) {
	dir := t.TempDir()
	c := loggedInClient(t, dir)
	if err := c.logout(time.Second); err != nil {
		t.Fatal(err)
	}
	before := map[string]os.FileInfo{}
	for _, name := range []string{"session.db", "chats.db"} {
		info, err := os.Stat(filepath.Join(dir, name))
		if err != nil {
			t.Fatalf("cerrar sesión quitó %s: %v", name, err)
		}
		before[name] = info
	}
	if _, err := c.db.Exec(`INSERT INTO whatsmeow_lid_map VALUES('lid-nuevo','34600000009')`); err != nil {
		t.Fatal(err)
	}
	if _, err := c.chats.Update("9@s.whatsapp.net", func(chat *store.Chat) { chat.Name = "nuevo sintetico" }); err != nil {
		t.Fatal(err)
	}
	c.Close()
	assertNothingClear(t, dir)
	again := openEncryptedClient(t, dir)
	defer again.Close()
	for name, info := range before {
		after, err := os.Stat(filepath.Join(dir, name))
		if err != nil || !os.SameFile(info, after) {
			t.Errorf("%s no es el mismo archivo que tras cerrar sesión (%v)", name, err)
		}
	}
	var lid string
	if err := again.db.QueryRow(`SELECT lid FROM whatsmeow_lid_map WHERE pn='34600000009'`).Scan(&lid); err != nil || lid != "lid-nuevo" {
		t.Errorf("la sesión nueva no sobrevivió: %q %v", lid, err)
	}
	if chat, err := again.chats.Get("9@s.whatsapp.net"); err != nil || chat.Name != "nuevo sintetico" {
		t.Errorf("el chat nuevo no sobrevivió: %+v %v", chat, err)
	}
}

// openUnder lista los archivos bajo dir que este proceso tiene abiertos.
func openUnder(t *testing.T, dir string) []string {
	t.Helper()
	real, err := filepath.EvalSymlinks(dir)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	if entries, err := os.ReadDir("/proc/self/fd"); err == nil {
		for _, entry := range entries {
			if target, err := os.Readlink("/proc/self/fd/" + entry.Name()); err == nil && strings.HasPrefix(target, real+"/") {
				out = append(out, target)
			}
		}
		return out
	}
	lsof, err := exec.LookPath("lsof")
	if err != nil {
		t.Log("AVISO: sin /proc ni lsof; no se comprueban los descriptores")
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	listing, err := exec.CommandContext(ctx, lsof, "-a", "-p", strconv.Itoa(os.Getpid()), "-Fn").Output()
	if err != nil {
		t.Fatalf("lsof: %v", err)
	}
	for _, line := range bytes.Split(listing, []byte("\n")) {
		if name, ok := strings.CutPrefix(string(line), "n"); ok && strings.HasPrefix(name, real+"/") {
			out = append(out, name)
		}
	}
	return out
}

// Hueco: justo en el momento del fallo de chats.db, sin restos ni descriptores.
func TestChatsFailureLeavesNoLeftoversNorDescriptorsRightAway(t *testing.T) {
	dir := t.TempDir()
	legacySession(t, dir)
	damaged := append([]byte("SQLite format 3\x00"), bytes.Repeat([]byte{0x5a}, 4096)...)
	if err := os.WriteFile(filepath.Join(dir, "chats.db"), damaged, 0o600); err != nil {
		t.Fatal(err)
	}
	c, err := OpenWithKey(dir, filepath.Join(dir, "media-cache"), masterKey(), func(string, any) {})
	if c != nil {
		c.Close()
	}
	if err == nil {
		t.Fatal("una chats.db dañada no dio error")
	}
	entries, readErr := os.ReadDir(dir)
	if readErr != nil {
		t.Fatal(readErr)
	}
	for _, entry := range entries {
		for _, needle := range []string{".plain", ".encrypting", "-journal"} {
			if strings.Contains(entry.Name(), needle) {
				t.Errorf("tras el fallo queda %s", entry.Name())
			}
		}
	}
	if open := openUnder(t, dir); len(open) != 0 {
		t.Errorf("tras el fallo quedan abiertos: %v", open)
	}
}
