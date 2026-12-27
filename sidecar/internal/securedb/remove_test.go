package securedb_test

import (
	"os"
	"path/filepath"
	"testing"

	"whatsapp-app/sidecar/internal/securedb"
)

func plant(t *testing.T, suffixes []string) (string, string) {
	t.Helper()
	dir := workDir(t)
	path := filepath.Join(dir, "chats.db")
	for _, s := range suffixes {
		must(t, os.WriteFile(path+s, []byte(marker), 0600))
	}
	return dir, path
}

func TestRemoveBorraTodoYSoloLoSuyo(t *testing.T) {
	var all []string
	for _, base := range []string{"", ".encrypting", ".plain"} {
		for _, aux := range []string{"", "-wal", "-shm"} {
			all = append(all, base+aux)
		}
	}
	dir, path := plant(t, all)
	neighbours := []string{"session.db", "session.db-wal", "chats.db.otro", "chats.dbx"}
	for _, n := range neighbours {
		must(t, os.WriteFile(filepath.Join(dir, n), []byte("ajeno"), 0600))
	}
	must(t, securedb.Remove(path))
	for _, s := range all {
		if exists(path + s) {
			t.Errorf("queda chats.db%s", s)
		}
	}
	for _, n := range neighbours {
		if !exists(filepath.Join(dir, n)) {
			t.Errorf("borró %s", n)
		}
	}
	must(t, securedb.Remove(path)) // repetir no es un error
}

// Un -journal en claro también es un resto de la migración (C4 y C9).
func TestRemoveBorraDiarios(t *testing.T) {
	suffixes := []string{"-journal", ".encrypting-journal", ".plain-journal"}
	_, path := plant(t, suffixes)
	must(t, securedb.Remove(path))
	for _, s := range suffixes {
		if exists(path + s) {
			t.Errorf("queda chats.db%s", s)
		}
	}
}

func TestRemoveSoloRestos(t *testing.T) {
	dir, path := plant(t, []string{".plain", ".encrypting"})
	must(t, securedb.Remove(path))
	if n := len(files(t, dir, false)); n != 0 {
		t.Errorf("quedan %d archivos", n)
	}
}

func TestRemoveTrasUsoReal(t *testing.T) {
	base := newOld(t, "session.db", 10)
	mustMigrate(t, base, securedb.Migrated)
	must(t, securedb.Remove(base.path))
	if n := len(files(t, base.dir, false)); n != 0 {
		t.Errorf("quedan %d archivos", n)
	}
}
