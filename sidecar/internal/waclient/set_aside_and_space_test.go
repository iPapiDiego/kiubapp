package waclient

// R1: las copias apartadas solo se borran cuando la persona cierra sesión.
// m2: el cierre pedido borra también un apartado incompleto.
// m3: un .encrypting sobrante no cuenta contra el espacio.

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/securedb"
)

const (
	asideDone    = "sin-clave-20261226T201500Z"
	asidePartial = ".apartando-20261226T201600Z"
)

func makeAside(t *testing.T, dir string, names ...string) {
	t.Helper()
	for _, name := range names {
		if err := os.MkdirAll(filepath.Join(dir, name), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, name, "chats.db"), []byte("sintetico"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
}

func assertAsideKept(t *testing.T, dir string, names ...string) {
	t.Helper()
	for _, name := range names {
		if _, err := os.Stat(filepath.Join(dir, name, "chats.db")); err != nil {
			t.Errorf("se borró %s sin que la persona cerrara sesión: %v", name, err)
		}
	}
}

func assertAccountDeleted(t *testing.T, c *Client) {
	t.Helper()
	var count int
	if err := c.db.QueryRow("SELECT count(*) FROM whatsmeow_device").Scan(&count); err != nil || count != 0 {
		t.Errorf("la sesión sigue: %d %v", count, err)
	}
	if _, err := c.chats.Get("1@s.whatsapp.net"); err == nil {
		t.Error("el chat sigue")
	}
}

func TestRemoteLogoutKeepsSetAsideFolders(t *testing.T) {
	dir := t.TempDir()
	c := loggedInClient(t, dir)
	makeAside(t, dir, asideDone, asidePartial)
	if err := c.remoteLogout(); err != nil {
		t.Fatal(err)
	}
	assertAccountDeleted(t, c)
	assertAsideKept(t, dir, asideDone, asidePartial)
}

func TestRevocationEventKeepsSetAsideFolders(t *testing.T) {
	dir := t.TempDir()
	c := loggedInClient(t, dir)
	makeAside(t, dir, asideDone, asidePartial)
	c.onEvent(&events.LoggedOut{OnConnect: true, Reason: events.ConnectFailureLoggedOut})
	c.wg.Wait()
	if state := c.State(); state != "logged_out" {
		t.Fatalf("estado = %s", state)
	}
	assertAccountDeleted(t, c)
	assertAsideKept(t, dir, asideDone, asidePartial)
}

func TestLogoutRemovesUnfinishedSetAside(t *testing.T) {
	dir := t.TempDir()
	c := loggedInClient(t, dir)
	makeAside(t, dir, asideDone, asidePartial, ".ajena")
	if err := c.logout(time.Second); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{asideDone, asidePartial} {
		if _, err := os.Lstat(filepath.Join(dir, name)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("cerrar sesión conservó %s", name)
		}
	}
	assertAsideKept(t, dir, ".ajena")
}

// Si los chats no se pueden borrar, las copias apartadas todavía no se tocan.
func TestLogoutDeletesSetAsideFoldersLast(t *testing.T) {
	dir := t.TempDir()
	c := loggedInClient(t, dir)
	makeAside(t, dir, asideDone, asidePartial)
	if err := c.chats.Close(); err != nil {
		t.Fatal(err)
	}
	if err := c.logout(time.Second); !errors.Is(err, ErrLocalDelete) {
		t.Fatalf("error = %v; la prueba necesita que falle el borrado de chats", err)
	}
	assertAsideKept(t, dir, asideDone, asidePartial)
}

// Si falla el borrado de una copia apartada, se informa, pero la cuenta ya está borrada.
func TestSetAsideDeletionFailureIsReportedAfterDeletingTheAccount(t *testing.T) {
	dir := t.TempDir()
	c := loggedInClient(t, dir)
	makeAside(t, dir, asideDone)
	locked := filepath.Join(dir, asideDone)
	if err := os.Chmod(locked, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(locked, 0o700) })
	if err := c.logout(time.Second); !errors.Is(err, ErrLocalDelete) {
		t.Errorf("error = %v, se esperaba ErrLocalDelete", err)
	}
	assertAccountDeleted(t, c)
}

// diskWithRoom simula un disco donde cada .encrypting sobrante ocupa sitio.
func diskWithRoom(t *testing.T, dir string, room uint64) {
	t.Helper()
	old := securedb.AvailableBytes
	securedb.AvailableBytes = func(string) (uint64, error) {
		free := room
		for _, name := range []string{"session.db.encrypting", "chats.db.encrypting"} {
			if info, err := os.Stat(filepath.Join(dir, name)); err == nil {
				free -= min(free, uint64(info.Size()))
			}
		}
		return free, nil
	}
	t.Cleanup(func() { securedb.AvailableBytes = old })
}

func fileSize(t *testing.T, path string) uint64 {
	t.Helper()
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	return uint64(info.Size())
}

func TestStaleEncryptingCopyIsRemovedBeforeMeasuringSpace(t *testing.T) {
	for _, original := range []string{"path", "plain"} {
		t.Run(original, func(t *testing.T) {
			dir := t.TempDir()
			legacySession(t, dir)
			legacyHistory(t, dir)
			chats := filepath.Join(dir, "chats.db")
			room := fileSize(t, chats) + fileSize(t, filepath.Join(dir, "session.db")) + 1024
			if original == "plain" {
				if err := os.Rename(chats, chats+".plain"); err != nil {
					t.Fatal(err)
				}
			}
			if err := os.WriteFile(chats+".encrypting", bytes.Repeat([]byte{9}, 1<<20), 0o600); err != nil {
				t.Fatal(err)
			}
			diskWithRoom(t, dir, room)
			c, err := OpenWithKey(dir, filepath.Join(t.TempDir(), "cache"), masterKey(), nil)
			if err != nil {
				t.Fatalf("la copia sobrante impidió migrar: %v", err)
			}
			defer c.Close()
			assertSessionKept(t, c)
			assertChatKept(t, c)
		})
	}
}

// Sin original del que volver a copiar, el .encrypting puede ser lo único que queda.
func TestEncryptingCopyWithoutOriginalIsNotRemoved(t *testing.T) {
	dir := t.TempDir()
	legacySession(t, dir)
	orphan := filepath.Join(dir, "chats.db.encrypting")
	if err := os.WriteFile(orphan, []byte("unica copia sintetica"), 0o600); err != nil {
		t.Fatal(err)
	}
	diskWithRoom(t, dir, 1)
	if _, err := OpenWithKey(dir, filepath.Join(t.TempDir(), "cache"), masterKey(), nil); !errors.Is(err, securedb.ErrNoSpace) {
		t.Fatalf("error = %v, se esperaba ErrNoSpace", err)
	}
	if b, err := os.ReadFile(orphan); err != nil || string(b) != "unica copia sintetica" {
		t.Errorf("se tocó un .encrypting sin original: %q %v", b, err)
	}
}
