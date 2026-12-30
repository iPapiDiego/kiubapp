package backup_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"whatsapp-app/sidecar/internal/backup"
)

const fix2Aside = "antes-de-restaurar-20260101T000000Z"

// activated deja la copia ya activada y el apunte sin borrar, como tras un corte.
func activated(t *testing.T) (dir string) {
	t.Helper()
	dir, _, _ = copied(t)
	ask(t, dir)
	_, err := restore(t, dir, failAt("clear-request", errors.New("corte")))
	if err == nil || !exists(pointerPath(dir)) {
		t.Fatalf("no quedó el corte: %v", err)
	}
	return dir
}

// writePointerTo apunta a mano una carpeta apartada ya creada.
func writePointerTo(t *testing.T, dir string) string {
	t.Helper()
	folder := filepath.Join(dir, fix2Aside)
	must(t, os.MkdirAll(folder, 0700))
	must(t, os.MkdirAll(filepath.Join(dir, "copia"), 0700))
	must(t, os.WriteFile(pointerPath(dir), []byte(`{"folder":"`+fix2Aside+`"}`), 0600))
	return folder
}

// F1: base dañada y apartada sana: no se toca nada.
func TestF1BaseDanadaConApartadaSanaNoTocaNada(t *testing.T) {
	dir := activated(t)
	damage(t, basePath(dir))
	must(t, os.Remove(copyPath(dir)))
	before := files(t, dir)
	restored, err := restore(t, dir, backup.Hooks{})
	if restored || !errors.Is(err, backup.ErrBackup) {
		t.Fatalf("restaurada=%v error=%v", restored, err)
	}
	after := files(t, dir)
	// Una lectura puede dejar un -wal vacío; no es un cambio de datos.
	for name := range after {
		if _, ok := before[name]; !ok && filepath.Ext(name) == ".db-wal" {
			if info, err := os.Stat(dir + name); err == nil && info.Size() == 0 {
				delete(after, name)
			}
		}
	}
	assertSameFiles(t, before, after)
}

// F2: si devolver el -wal pisaría otro, no se toca nada.
func TestF2WalQueNoSePuedeDevolverNoTocaNada(t *testing.T) {
	dir, _, _ := copied(t)
	ask(t, dir)
	folder := writePointerTo(t, dir)
	must(t, os.WriteFile(filepath.Join(folder, "chats.db-wal"), []byte("apartado inventado"), 0600))
	must(t, os.WriteFile(basePath(dir)+"-wal", []byte("activo inventado"), 0600))
	before := files(t, dir)
	restored, err := restore(t, dir, backup.Hooks{})
	if restored || !errors.Is(err, backup.ErrBackup) {
		t.Fatalf("restaurada=%v error=%v", restored, err)
	}
	assertSameFiles(t, before, files(t, dir))
}

// assertBaseUntouched exige que Ensure falle sin escribir en chats.db.
func assertBaseUntouched(t *testing.T, dir string) {
	t.Helper()
	before, err := os.ReadFile(basePath(dir))
	must(t, err)
	made, err := ensure(t, dir, backup.Hooks{})
	if made || err == nil {
		t.Errorf("Ensure sobre una base mala: hecha=%v error=%v", made, err)
	}
	after, err := os.ReadFile(basePath(dir))
	must(t, err)
	if string(before) != string(after) {
		t.Error("Ensure escribió en la base")
	}
	if info, err := os.Stat(basePath(dir) + "-wal"); err == nil && info.Size() != 0 {
		t.Errorf("Ensure dejó %d bytes en el -wal", info.Size())
	}
}

// F3: integrity_check va antes de crear la época.
func TestF3BaseDanadaNoRecibeNiUnByte(t *testing.T) {
	cases := map[string]string{
		"sin la fila":  "DELETE FROM app_metadata",
		"sin la tabla": "DROP TABLE app_metadata",
	}
	for name, query := range cases {
		t.Run(name, func(t *testing.T) {
			dir := newDir(t)
			newBase(t, dir, epochA, 600)
			db := openDB(t, basePath(dir))
			run(t, db, query)
			must(t, db.Close())
			damage(t, basePath(dir))
			must(t, os.WriteFile(genPath(dir), []byte("1"), 0600))
			assertBaseUntouched(t, dir)
		})
	}
}

// F3: un error al leer la época que no sea «falta la tabla o la fila» no escribe.
func TestF3EpocaIlegibleNoEscribe(t *testing.T) {
	cases := map[string][]string{
		"columna ausente": {"DROP TABLE app_metadata", "CREATE TABLE app_metadata (key TEXT PRIMARY KEY, otra TEXT)"},
		"valor nulo": {"DROP TABLE app_metadata", "CREATE TABLE app_metadata (key TEXT PRIMARY KEY, value TEXT)",
			"INSERT INTO app_metadata VALUES('account_epoch',NULL)"},
	}
	for name, queries := range cases {
		t.Run(name, func(t *testing.T) {
			dir := newDir(t)
			newBase(t, dir, epochA, 20)
			db := openDB(t, basePath(dir))
			for _, query := range queries {
				run(t, db, query)
			}
			must(t, db.Close())
			must(t, os.WriteFile(genPath(dir), []byte("1"), 0600))
			assertBaseUntouched(t, dir)
		})
	}
}

// F4: sin data-generation pero con copia válida, la copia no se repite.
func TestF4GeneracionAusenteConCopiaValidaNoRecopia(t *testing.T) {
	dir := newDir(t)
	newBase(t, dir, epochA, 600)
	mark(t, dir, epochA)
	must(t, os.WriteFile(genPath(dir), []byte("1"), 0600))
	mustEnsure(t, dir)
	addRow(t, dir, "z-nuevo")
	before, err := os.ReadFile(copyPath(dir))
	must(t, err)
	info, err := os.ReadFile(infoPath(dir))
	must(t, err)
	must(t, os.Remove(genPath(dir)))

	made, err := backup.Ensure(context.Background(), dir, master(), backup.Hooks{})
	must(t, err)
	if made {
		t.Error("repitió la copia")
	}
	after, err := os.ReadFile(copyPath(dir))
	must(t, err)
	infoAfter, err := os.ReadFile(infoPath(dir))
	must(t, err)
	if string(before) != string(after) || string(info) != string(infoAfter) {
		t.Error("la copia cambió")
	}
	if got := generation(t, dir); got != "2" {
		t.Errorf("generación %q", got)
	}
}

// F4: la copia de otra cuenta no protege la base actual.
func TestF4GeneracionAusenteConCopiaDeOtraCuentaSiCopia(t *testing.T) {
	dir := newDir(t)
	newBase(t, dir, epochA, 600)
	mark(t, dir, epochA)
	mustEnsure(t, dir)
	mark(t, dir, epochB)
	_ = os.Remove(genPath(dir))
	mustEnsure(t, dir)
}

// F6: los temporales propios desaparecen al borrar la cuenta y las copias.
func TestF6BorraLosTemporalesDeCuentaYGeneracion(t *testing.T) {
	cases := map[string]struct {
		erase func(string) error
		names []string
	}{
		"ClearAccount": {backup.ClearAccount, []string{".cuenta-actual.nuevo"}},
		"RemoveAll":    {backup.RemoveAll, []string{".cuenta-actual.nuevo", ".data-generation.nuevo"}},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			dir := newDir(t)
			for _, n := range tc.names {
				must(t, os.WriteFile(filepath.Join(dir, n), []byte(epochA), 0600))
			}
			must(t, tc.erase(dir))
			for _, n := range tc.names {
				if exists(filepath.Join(dir, n)) {
					t.Errorf("quedó %s", n)
				}
			}
		})
	}
}
