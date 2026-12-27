package store

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
)

// M1: tras cerrar sesión (Clear) y volver a escribir, chats.db-wal y chats.db-shm
// existen, son 0600 y la base sigue en WAL; también tras reabrir y repetir.
func TestAuxFilesStayPrivateAfterClearAndNewWrites(t *testing.T) {
	old := syscall.Umask(0o022)
	defer syscall.Umask(old)
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.Close() }()

	write := func(stage string) {
		t.Helper()
		if _, err := s.Update("100@s.whatsapp.net", func(c *Chat) { c.Last = &Last{Timestamp: 1, Preview: "sintetico"} }); err != nil {
			t.Fatalf("%s: %v", stage, err)
		}
		if _, err := s.List(Query{Filter: "all", Limit: 10}); err != nil {
			t.Fatalf("%s: %v", stage, err)
		}
		var mode string
		if err := s.db.QueryRow("PRAGMA journal_mode").Scan(&mode); err != nil || mode != "wal" {
			t.Errorf("%s: journal_mode=%q (%v)", stage, mode, err)
		}
		for _, suffix := range []string{"-wal", "-shm"} {
			info, err := os.Stat(filepath.Join(dir, "chats.db"+suffix))
			if err != nil {
				t.Errorf("%s: falta chats.db%s: %v", stage, suffix, err)
			} else if info.Mode().Perm() != 0o600 {
				t.Errorf("%s: chats.db%s tiene permisos %o", stage, suffix, info.Mode().Perm())
			}
		}
	}

	write("antes de cerrar sesión")
	for _, stage := range []string{"primer cierre", "segundo cierre"} {
		if err := s.Clear(); err != nil {
			t.Fatal(err)
		}
		write(stage)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	if s, err = Open(dir); err != nil {
		t.Fatal(err)
	}
	write("tras reabrir")
	if err := s.Clear(); err != nil {
		t.Fatal(err)
	}
	write("cierre tras reabrir")
}
