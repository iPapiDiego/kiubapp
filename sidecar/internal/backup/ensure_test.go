package backup_test

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"net/url"
	"os"
	"reflect"
	"testing"

	"whatsapp-app/sidecar/internal/backup"
	"whatsapp-app/sidecar/internal/securedb"
)

func TestCopiaCifradaLegibleYConPasosEnOrden(t *testing.T) {
	dir := newDir(t)
	newBase(t, dir, epochA, 200)
	want := ids(t, basePath(dir))
	var steps []string
	made, err := ensure(t, dir, backup.Hooks{Step: func(s string) error {
		steps = append(steps, s)
		if s != "generation" && generation(t, dir) != "" {
			t.Errorf("la generación se escribió antes de %s", s)
		}
		return nil
	}})
	must(t, err)
	if !made {
		t.Fatal("no se hizo la copia")
	}
	if !reflect.DeepEqual(steps, ensureSteps) {
		t.Errorf("pasos: %v", steps)
	}
	if got := ids(t, copyPath(dir)); got != want {
		t.Errorf("copia %q, se esperaba %q", got, want)
	}
	if got := ids(t, basePath(dir)); got != want {
		t.Errorf("la base cambió: %q", got)
	}
	if generation(t, dir) != "2" {
		t.Errorf("generación %q", generation(t, dir))
	}
	raw, err := os.ReadFile(copyPath(dir))
	must(t, err)
	for _, clear := range []string{"SQLite format 3", marker, "CREATE TABLE", epochA} {
		if bytes.Contains(raw, []byte(clear)) {
			t.Errorf("la copia contiene %q en claro", clear)
		}
	}
	if db, err := securedb.Open(copyPath(dir), otherMaster().Derive("chats.db"), securedb.Options{ReadOnly: true}); err == nil {
		db.Close()
		t.Error("la copia se abre con otra clave")
	}
	if exists(pendingPath(dir)) {
		t.Error("queda la copia a medias")
	}
}

func TestPermisosPrivados(t *testing.T) {
	dir := newDir(t)
	newBase(t, dir, epochA, 20)
	mustEnsure(t, dir)
	for path, mode := range map[string]os.FileMode{
		dir + "/copia": 0700, copyPath(dir): 0600, infoPath(dir): 0600, genPath(dir): 0600,
	} {
		info, err := os.Stat(path)
		must(t, err)
		if info.Mode().Perm() != mode {
			t.Errorf("%s: %o", info.Name(), info.Mode().Perm())
		}
	}
}

func TestIncluyeElWALPendiente(t *testing.T) {
	dir := newDir(t)
	newBase(t, dir, epochA, 20)
	leaveWAL(t, dir, "z-solo-wal")
	mustEnsure(t, dir)
	if got, want := ids(t, copyPath(dir)), epochA+" 21 z-solo-wal"; got != want {
		t.Errorf("copia %q, se esperaba %q", got, want)
	}
}

func TestCuandoNoSeCopia(t *testing.T) {
	t.Run("sin base", func(t *testing.T) {
		dir := newDir(t)
		made, err := ensure(t, dir, backup.Hooks{})
		must(t, err)
		if made || exists(copyPath(dir)) || exists(basePath(dir)) {
			t.Error("sin base no se copia ni se crea nada")
		}
		if generation(t, dir) != "2" {
			t.Errorf("generación %q", generation(t, dir))
		}
	})
	t.Run("base recién creada vacía", func(t *testing.T) {
		dir := newDir(t)
		must(t, os.WriteFile(basePath(dir), nil, 0600))
		made, err := ensure(t, dir, backup.Hooks{})
		must(t, err)
		if made || exists(copyPath(dir)) || generation(t, dir) != "2" {
			t.Errorf("copia=%v generación=%q", made, generation(t, dir))
		}
	})
	for _, value := range []string{"2", "3"} {
		t.Run("generación "+value, func(t *testing.T) {
			dir := newDir(t)
			newBase(t, dir, epochA, 20)
			must(t, os.WriteFile(genPath(dir), []byte(value), 0600))
			before := files(t, dir)
			made, err := ensure(t, dir, backup.Hooks{})
			must(t, err)
			if made {
				t.Error("no había que copiar")
			}
			assertSameFiles(t, before, files(t, dir))
		})
	}
}

func TestGeneracionMenorVuelveACopiar(t *testing.T) {
	dir := newDir(t)
	newBase(t, dir, epochA, 20)
	mustEnsure(t, dir)
	addRow(t, dir, "z-nuevo")
	must(t, os.WriteFile(genPath(dir), []byte("1"), 0600))
	mustEnsure(t, dir)
	if got := ids(t, copyPath(dir)); got != epochA+" 21 z-nuevo" {
		t.Errorf("la copia no se sustituyó: %q", got)
	}
}

// La base en claro la migra el sidecar antes; Ensure no la copia ni la da por
// copiada.
func TestEnsureSobreBaseEnClaroNoHaceNada(t *testing.T) {
	for _, previous := range []string{"", "1"} {
		t.Run("generación "+previous, func(t *testing.T) {
			dir := newDir(t)
			db, err := sql.Open("sqlite3", (&url.URL{Scheme: "file", Path: basePath(dir)}).String())
			must(t, err)
			run(t, db, "CREATE TABLE messages (id TEXT PRIMARY KEY, data BLOB NOT NULL)")
			run(t, db, "INSERT INTO messages VALUES('m1',?)", []byte(marker))
			must(t, db.Close())
			if previous != "" {
				must(t, os.WriteFile(genPath(dir), []byte(previous), 0600))
			}
			before := files(t, dir)
			made, err := ensure(t, dir, backup.Hooks{})
			must(t, err)
			if made || generation(t, dir) != previous || exists(copyPath(dir)) {
				t.Errorf("copia=%v generación=%q", made, generation(t, dir))
			}
			assertSameFiles(t, before, files(t, dir))
		})
	}
}

func TestRepetirEnsureNoCambiaNada(t *testing.T) {
	dir := newDir(t)
	newBase(t, dir, epochA, 20)
	mustEnsure(t, dir)
	before := files(t, dir)
	made, err := ensure(t, dir, backup.Hooks{})
	must(t, err)
	if made {
		t.Error("la segunda vez volvió a copiar")
	}
	assertSameFiles(t, before, files(t, dir))
}

// withOldCopy deja una copia válida antigua, datos nuevos y generación 1.
func withOldCopy(t testing.TB) (dir, old, current string) {
	t.Helper()
	dir = newDir(t)
	newBase(t, dir, epochA, 600)
	mustEnsure(t, dir)
	old = ids(t, copyPath(dir))
	addRow(t, dir, "z-nuevo")
	current = ids(t, basePath(dir))
	must(t, os.WriteFile(genPath(dir), []byte("1"), 0600))
	return dir, old, current
}

func TestFallosNoTocanNadaYConservanLaCopia(t *testing.T) {
	free := func(n uint64, err error) backup.Hooks {
		return backup.Hooks{FreeBytes: func(string) (uint64, error) { return n, err }}
	}
	cases := []struct {
		name    string
		key     securedb.Key
		hooks   backup.Hooks
		spoil   bool
		wantErr error
	}{
		{"sin espacio", master(), free(1, nil), false, securedb.ErrNoSpace},
		{"no se puede medir", master(), free(0, errors.New("fallo")), false, backup.ErrBackup},
		{"clave equivocada", otherMaster(), backup.Hooks{}, false, securedb.ErrKey},
		{"clave vacía", securedb.Key{}, backup.Hooks{}, false, securedb.ErrKey},
		{"origen dañado", master(), backup.Hooks{}, true, backup.ErrBackup},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			dir, old, _ := withOldCopy(t)
			if c.spoil {
				damage(t, basePath(dir))
			}
			before := files(t, dir)
			made, err := backup.Ensure(context.Background(), dir, c.key, c.hooks)
			assertSafeError(t, dir, err)
			if made || !errors.Is(err, c.wantErr) {
				t.Fatalf("copia=%v error=%v, se esperaba %v", made, err, c.wantErr)
			}
			assertSameFiles(t, before, files(t, dir))
			if got := ids(t, copyPath(dir)); got != old {
				t.Errorf("la copia anterior cambió: %q", got)
			}
		})
	}
}

func TestContextoCanceladoNoTocaNada(t *testing.T) {
	dir, _, _ := withOldCopy(t)
	before := files(t, dir)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	made, err := backup.Ensure(ctx, dir, master(), backup.Hooks{})
	if made || !(errors.Is(err, context.Canceled) || errors.Is(err, backup.ErrBackup)) {
		t.Fatalf("copia=%v error=%v", made, err)
	}
	assertSameFiles(t, before, files(t, dir))
}

func TestRestoDeCopiaSeBorraAntesDeMedir(t *testing.T) {
	dir, _, current := withOldCopy(t)
	must(t, os.WriteFile(pendingPath(dir), bytes.Repeat([]byte{9}, 8192), 0600))
	measured := false
	made, err := ensure(t, dir, backup.Hooks{FreeBytes: func(string) (uint64, error) {
		measured = true
		if exists(pendingPath(dir)) {
			t.Error("el resto seguía al medir el espacio")
		}
		return 1 << 40, nil
	}})
	must(t, err)
	if !made || !measured || ids(t, copyPath(dir)) != current {
		t.Errorf("copia=%v medido=%v", made, measured)
	}
}

func TestErrorEnCadaPasoDeEnsure(t *testing.T) {
	for _, step := range ensureSteps {
		t.Run(step, func(t *testing.T) {
			dir, old, current := withOldCopy(t)
			made, err := ensure(t, dir, failAt(step, errors.New("corte")))
			if made || !errors.Is(err, backup.ErrBackup) {
				t.Fatalf("copia=%v error=%v", made, err)
			}
			assertEnsureCut(t, dir, step, old, current)
		})
	}
}

// assertEnsureCut comprueba el estado tras un corte y el arranque siguiente.
func assertEnsureCut(t testing.TB, dir, step, old, current string) {
	t.Helper()
	if got := ids(t, basePath(dir)); got != current {
		t.Errorf("la base cambió: %q", got)
	}
	if generation(t, dir) != "1" {
		t.Errorf("generación %q tras fallar", generation(t, dir))
	}
	got := ids(t, copyPath(dir))
	if step == "generation" {
		if got != current {
			t.Errorf("copia %q, se esperaba la nueva", got)
		}
	} else if got != old {
		t.Errorf("la copia anterior no se conservó: %q", got)
	}
	mustEnsure(t, dir)
	if ids(t, copyPath(dir)) != current || generation(t, dir) != "2" || exists(pendingPath(dir)) {
		t.Error("el arranque siguiente no dejó la copia completa")
	}
}
