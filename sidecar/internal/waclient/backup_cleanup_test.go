package waclient

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func makeBackupArtifacts(t *testing.T, dir string) []string {
	t.Helper()
	copia := filepath.Join(dir, "copia")
	aside := filepath.Join(dir, "antes-de-restaurar-20260101T000000Z")
	if err := os.MkdirAll(copia, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(aside, 0700); err != nil {
		t.Fatal(err)
	}
	files := map[string]string{
		filepath.Join(copia, "chats.db"):           "sintetico",
		filepath.Join(copia, "info.json"):          `{"created_at":1,"generation":2,"bytes":9}`,
		filepath.Join(copia, "restaurar"):          "",
		filepath.Join(aside, "chats.db"):           "sintetico",
		filepath.Join(dir, "chats.db.restaurando"): "sintetico",
	}
	var paths []string
	for path, data := range files {
		if err := os.WriteFile(path, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
		paths = append(paths, path)
	}
	return append(paths, copia, aside)
}

func assertGone(t *testing.T, paths []string) {
	t.Helper()
	for _, path := range paths {
		if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("quedó %s (%v)", filepath.Base(path), err)
		}
	}
}

func assertPresent(t *testing.T, paths []string) {
	t.Helper()
	for _, path := range paths {
		if _, err := os.Lstat(path); err != nil {
			t.Errorf("desapareció %s: %v", filepath.Base(path), err)
		}
	}
}

func TestPersonLogoutRemovesBackupArtifacts(t *testing.T) {
	dir := t.TempDir()
	c := loggedInClient(t, dir)
	paths := makeBackupArtifacts(t, dir)
	if err := c.logout(time.Second); err != nil {
		t.Fatal(err)
	}
	assertGone(t, paths)
	if _, err := os.Stat(filepath.Join(dir, "chats.db")); err != nil {
		t.Errorf("se borró la base actual: %v", err)
	}
}

func TestRemoteLogoutKeepsBackupArtifacts(t *testing.T) {
	dir := t.TempDir()
	c := loggedInClient(t, dir)
	paths := makeBackupArtifacts(t, dir)
	if err := c.remoteLogout(); err != nil {
		t.Fatal(err)
	}
	assertPresent(t, paths)
}

func TestStartupMarksAccountAndEpochChangeUpdatesIt(t *testing.T) {
	dir := t.TempDir()
	c := openEncryptedClient(t, dir)
	defer c.Close()
	accountPath := filepath.Join(dir, "cuenta-actual")
	info, err := os.Stat(accountPath)
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("cuenta-actual inicial: %v %v", info, err)
	}
	first, err := c.AccountEpoch()
	if err != nil || first == "" {
		t.Fatalf("época inicial: %q %v", first, err)
	}
	raw, err := os.ReadFile(accountPath)
	if err != nil || strings.TrimSpace(string(raw)) != first {
		t.Fatalf("cuenta-actual = %q, se esperaba %q (%v)", raw, first, err)
	}
	if err := c.chats.Clear(); err != nil {
		t.Fatal(err)
	}
	second, err := c.AccountEpoch()
	if err != nil || second == "" || second == first {
		t.Fatalf("época nueva: %q %q %v", first, second, err)
	}
	raw, err = os.ReadFile(accountPath)
	if err != nil || strings.TrimSpace(string(raw)) != second {
		t.Fatalf("cuenta-actual no cambió: %q, se esperaba %q (%v)", raw, second, err)
	}
}
