package readingdiag

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDisabledDoesNotCreateFile(t *testing.T) {
	t.Setenv("KIUB_DIAG_LECTURAS", "")
	dir := t.TempDir()
	if Open(dir) != nil {
		t.Fatal("activado")
	}
	if _, err := os.Stat(filepath.Join(dir, "diag-lecturas.log")); !os.IsNotExist(err) {
		t.Fatalf("archivo creado: %v", err)
	}
}
func TestPrivateBoundedAndSanitized(t *testing.T) {
	t.Setenv("KIUB_DIAG_LECTURAS", "1")
	dir := t.TempDir()
	l := Open(dir)
	if l == nil {
		t.Fatal("apagado")
	}
	defer l.Close()
	l.Log(Event{Source: "jid@example.com", Kind: "secret-message", Class: "12345", Reason: "secret-id"})
	for i := 0; i < 2200; i++ {
		l.Log(Event{Source: "receipt", Kind: "read", Class: "grupo", Reason: "aplicado", IDs: 4, Known: 2, Before: 3, After: 1})
	}
	p := filepath.Join(dir, "diag-lecturas.log")
	st, err := os.Stat(p)
	if err != nil || st.Mode().Perm() != 0600 || st.Size() > 256*1024 {
		t.Fatalf("archivo %v error %v", st, err)
	}
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range []string{"jid@example.com", "secret-message", "12345", "secret-id"} {
		if strings.Contains(string(b), v) {
			t.Fatalf("dato filtrado %q", v)
		}
	}
}

func TestDoesNotFollowSymlink(t *testing.T) {
	t.Setenv("KIUB_DIAG_LECTURAS", "1")
	dir := t.TempDir()
	target := filepath.Join(t.TempDir(), "target")
	if err := os.WriteFile(target, []byte("safe"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, filepath.Join(dir, "diag-lecturas.log")); err != nil {
		t.Fatal(err)
	}
	l := Open(dir)
	if l == nil {
		t.Fatal("apagado")
	}
	l.Log(Event{Source: "conexion"})
	l.Close()
	b, err := os.ReadFile(target)
	if err != nil || string(b) != "safe" {
		t.Fatalf("modificado: %q err=%v", b, err)
	}
}
