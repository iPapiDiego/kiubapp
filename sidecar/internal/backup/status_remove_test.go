package backup_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/backup"
)

func TestStatusDescribeLaCopiaSinDatosPersonales(t *testing.T) {
	dir := newDir(t)
	if info, err := backup.Status(dir); err != nil || info != nil {
		t.Fatalf("sin copia: %v, %v", info, err)
	}
	newBase(t, dir, epochA, 20)
	start := time.Now().Unix()
	mustEnsure(t, dir)
	mark(t, dir, epochA)
	info, err := backup.Status(dir)
	must(t, err)
	stat, err := os.Stat(copyPath(dir))
	must(t, err)
	if info == nil || info.Generation != backup.Generation || info.Bytes != stat.Size() ||
		info.CreatedAt < start || info.CreatedAt > time.Now().Unix() {
		t.Fatalf("info: %+v", info)
	}
	raw, err := os.ReadFile(infoPath(dir))
	must(t, err)
	var fields map[string]any
	must(t, json.Unmarshal(raw, &fields))
	if len(fields) != 4 || fields["created_at"] == nil || fields["generation"] == nil || fields["bytes"] == nil ||
		fields["account"] != epochA {
		t.Errorf("info.json: %v", fields)
	}
}

func TestStatusNuloSiLaCopiaNoVale(t *testing.T) {
	spoil := map[string]func(dir string) error{
		"falta la base": func(dir string) error { return os.Remove(copyPath(dir)) },
		"base truncada": func(dir string) error { return os.Truncate(copyPath(dir), 100) },
		"falta info":    func(dir string) error { return os.Remove(infoPath(dir)) },
		"info ilegible": func(dir string) error { return os.WriteFile(infoPath(dir), []byte("{"), 0600) },
	}
	for name, arrange := range spoil {
		t.Run(name, func(t *testing.T) {
			dir := newDir(t)
			newBase(t, dir, epochA, 20)
			mustEnsure(t, dir)
			mark(t, dir, epochA)
			must(t, arrange(dir))
			info, err := backup.Status(dir)
			assertSafeError(t, dir, err)
			if info != nil {
				t.Errorf("se anuncia una copia que no vale: %+v", info)
			}
			if err != nil && err.Error() == "sin implementar" {
				t.Fatal(err)
			}
		})
	}
}

func TestRemoveAllBorraSoloLoSuyo(t *testing.T) {
	dir, _, _ := copied(t)
	ask(t, dir)
	_, err := restore(t, dir, backup.Hooks{})
	must(t, err)
	current := ids(t, basePath(dir))
	// Resto de una restauración cortada: también contiene mensajes.
	copyFile(t, basePath(dir), basePath(dir)+".restaurando")
	keep := []string{"data-generation", "notas.txt", "media/foto", "antes-de-otra-cosa/x"}
	for _, name := range keep[1:] {
		must(t, os.MkdirAll(filepath.Dir(filepath.Join(dir, name)), 0700))
		must(t, os.WriteFile(filepath.Join(dir, name), []byte("ajeno"), 0600))
	}
	must(t, backup.RemoveAll(dir))
	must(t, backup.RemoveAll(dir))
	if exists(filepath.Join(dir, "copia")) || len(setAside(t, dir)) != 0 || exists(basePath(dir)+".restaurando") {
		t.Error("quedaron datos de la copia")
	}
	for _, name := range keep {
		if !exists(filepath.Join(dir, name)) {
			t.Errorf("se borró %s", name)
		}
	}
	if ids(t, basePath(dir)) != current {
		t.Error("se tocó la base actual")
	}
}

// Un enlace con nombre propio se quita sin borrar lo que hay al otro lado.
func TestRemoveAllNoSigueEnlaces(t *testing.T) {
	dir := newDir(t)
	outside := t.TempDir()
	must(t, os.WriteFile(filepath.Join(outside, "ajeno"), []byte("x"), 0600))
	must(t, os.Symlink(outside, filepath.Join(dir, "copia")))
	must(t, os.Symlink(outside, filepath.Join(dir, "antes-de-restaurar-enlace")))
	err := backup.RemoveAll(dir)
	assertSafeError(t, dir, err)
	must(t, err)
	if !exists(filepath.Join(outside, "ajeno")) {
		t.Error("se borró un archivo fuera de la carpeta")
	}
}
