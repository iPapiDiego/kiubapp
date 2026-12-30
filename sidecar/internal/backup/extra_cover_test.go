package backup

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestRenameNoReplaceDistingueMovidoSinSincronizar(t *testing.T) {
	dir := t.TempDir()
	from := filepath.Join(dir, "origen")
	to := filepath.Join(dir, "destino")
	if err := os.WriteFile(from, []byte("dato"), 0600); err != nil {
		t.Fatal(err)
	}
	probe = func(op, path string) error {
		if op == "antes-renombrar" && path == from {
			return errors.New("corte")
		}
		return nil
	}
	err := renameNoReplace(from, to)
	probe = nil
	if err == nil || errors.Is(err, errRenamedUnsynced) {
		t.Fatalf("sin mover: error=%v", err)
	}
	if _, lerr := os.Lstat(from); lerr != nil {
		t.Fatalf("el origen desapareció sin moverse: %v", lerr)
	}
	if _, lerr := os.Lstat(to); !errors.Is(lerr, os.ErrNotExist) {
		t.Fatalf("apareció el destino: %v", lerr)
	}
	renamed := false
	probe = func(op, _ string) error {
		if op == "despues-renombrar" {
			renamed = true
		}
		if renamed && op == "antes-sync" {
			return errors.New("sin sync")
		}
		return nil
	}
	err = renameNoReplace(from, to)
	probe = nil
	t.Cleanup(func() { probe = nil })
	if !errors.Is(err, errRenamedUnsynced) {
		t.Fatalf("tras mover sin sincronizar: %v", err)
	}
	if _, lerr := os.Lstat(from); !errors.Is(lerr, os.ErrNotExist) {
		t.Errorf("el origen sigue: %v", lerr)
	}
	if raw, lerr := os.ReadFile(to); lerr != nil || string(raw) != "dato" {
		t.Errorf("el destino no tiene el dato: %q %v", raw, lerr)
	}
}

func TestD5SafeReplaceAtomicoGeneracionEInfo(t *testing.T) {
	for _, name := range []string{"data-generation", "copia/info.json"} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			if err := os.MkdirAll(filepath.Join(dir, "copia"), 0700); err != nil {
				t.Fatal(err)
			}
			target := filepath.Join(dir, name)
			var points []string
			probe = func(op, path string) error {
				points = append(points, op+" "+filepath.Base(path))
				return nil
			}
			if err := os.WriteFile(target, []byte("viejo"), 0600); err != nil {
				t.Fatal(err)
			}
			if err := safeReplaceFile(target, []byte("nuevo")); err != nil {
				t.Fatal(err)
			}
			probe = nil
			if len(points) == 0 {
				t.Fatal("sin puntos de sonda")
			}
			for n := range points {
				if err := os.WriteFile(target, []byte("viejo"), 0600); err != nil {
					t.Fatal(err)
				}
				count := 0
				probe = func(string, string) error {
					count++
					if count == n+1 {
						return errors.New("corte")
					}
					return nil
				}
				_ = safeReplaceFile(target, []byte("nuevo"))
				probe = nil
				raw, err := os.ReadFile(target)
				if err != nil || (string(raw) != "viejo" && string(raw) != "nuevo") {
					t.Fatalf("%s en el punto %d: %q %v", name, n+1, raw, err)
				}
			}
		})
	}
	t.Cleanup(func() { probe = nil })
}
