package backup_test

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"whatsapp-app/sidecar/internal/backup"
	"whatsapp-app/sidecar/internal/securedb"
)

// copied deja la copia (old), datos posteriores (current) y nada pedido.
func copied(t testing.TB) (dir, old, current string) {
	t.Helper()
	dir = newDir(t)
	newBase(t, dir, epochA, 600)
	mustEnsure(t, dir)
	old = ids(t, copyPath(dir))
	addRow(t, dir, "z-nuevo")
	return dir, old, ids(t, basePath(dir))
}

// ask deja la petición como el diseño, sin depender de RequestRestore.
func ask(t testing.TB, dir string) {
	t.Helper()
	must(t, os.MkdirAll(filepath.Dir(requestPath(dir)), 0700))
	must(t, os.WriteFile(requestPath(dir), nil, 0600))
}

func TestRequestRestoreCreaLaPeticionVacia(t *testing.T) {
	dir, _, current := copied(t)
	must(t, backup.RequestRestore(dir))
	must(t, backup.RequestRestore(dir))
	info, err := os.Stat(requestPath(dir))
	must(t, err)
	if info.Size() != 0 || info.Mode().Perm() != 0600 {
		t.Errorf("petición de %d bytes con permisos %o", info.Size(), info.Mode().Perm())
	}
	if ids(t, basePath(dir)) != current {
		t.Error("pedir la restauración cambió la base")
	}
}

func TestRestaurarNormal(t *testing.T) {
	dir, old, current := copied(t)
	ask(t, dir)
	var steps []string
	restored, err := restore(t, dir, backup.Hooks{Step: func(s string) error {
		steps = append(steps, s)
		if s == "activate" && !exists(pointerPath(dir)) {
			t.Error("se apartó la base sin apuntar la carpeta")
		}
		return nil
	}})
	must(t, err)
	if !restored || !reflect.DeepEqual(steps, restoreSteps) {
		t.Fatalf("restaurada=%v pasos=%v", restored, steps)
	}
	if got := ids(t, basePath(dir)); got != old {
		t.Errorf("base %q, se esperaba la copia %q", got, old)
	}
	aside := setAside(t, dir)
	if len(aside) != 1 || ids(t, aside[0]) != current {
		t.Fatalf("la base anterior no quedó apartada: %d", len(aside))
	}
	for path, mode := range map[string]os.FileMode{filepath.Dir(aside[0]): 0700, aside[0]: 0600, basePath(dir): 0600} {
		info, err := os.Stat(path)
		must(t, err)
		if info.Mode().Perm() != mode {
			t.Errorf("%s: %o", info.Name(), info.Mode().Perm())
		}
	}
	if exists(requestPath(dir)) || exists(pointerPath(dir)) || exists(basePath(dir)+".restaurando") || ids(t, copyPath(dir)) != old {
		t.Error("quedó la petición, el temporal o se perdió la copia")
	}
}

func TestApartaElWALPendiente(t *testing.T) {
	dir, old, _ := copied(t)
	leaveWAL(t, dir, "zz-solo-wal")
	ask(t, dir)
	restored, err := restore(t, dir, backup.Hooks{})
	must(t, err)
	if !restored || ids(t, basePath(dir)) != old {
		t.Fatal("no se restauró la copia limpia (¿quedó el WAL viejo junto a ella?)")
	}
	aside := setAside(t, dir)
	if len(aside) != 1 || ids(t, aside[0]) != epochA+" 602 zz-solo-wal" {
		t.Error("lo que solo estaba en el WAL no quedó apartado")
	}
}

func TestRepetirRestoreNoCambiaNada(t *testing.T) {
	dir, _, _ := copied(t)
	ask(t, dir)
	_, err := restore(t, dir, backup.Hooks{})
	must(t, err)
	before := files(t, dir)
	restored, err := restore(t, dir, backup.Hooks{})
	must(t, err)
	if restored {
		t.Error("restauró sin petición")
	}
	made, err := ensure(t, dir, backup.Hooks{})
	must(t, err)
	if made {
		t.Error("volvió a copiar tras restaurar")
	}
	assertSameFiles(t, before, files(t, dir))
}

// Dos restauraciones seguidas, aun en el mismo segundo, no se pisan.
func TestSegundaRestauracionNoPisaLoApartado(t *testing.T) {
	dir, old, first := copied(t)
	ask(t, dir)
	_, err := restore(t, dir, backup.Hooks{})
	must(t, err)
	addRow(t, dir, "z-otro")
	second := ids(t, basePath(dir))
	ask(t, dir)
	restored, err := restore(t, dir, backup.Hooks{})
	must(t, err)
	if !restored || ids(t, basePath(dir)) != old {
		t.Fatal("la segunda restauración falló")
	}
	got := map[string]bool{}
	for _, path := range setAside(t, dir) {
		got[ids(t, path)] = true
	}
	if !got[first] || !got[second] {
		t.Errorf("se perdió una base apartada: %v", got)
	}
}

// assertRejected: la petición se borra, la base no cambia y no se aparta nada.
func assertRejected(t testing.TB, dir, current string, restored bool, err, want error) {
	t.Helper()
	if restored || !errors.Is(err, want) {
		t.Fatalf("restaurada=%v error=%v, se esperaba %v", restored, err, want)
	}
	if exists(requestPath(dir)) {
		t.Error("la petición sigue: se reintentaría en bucle")
	}
	if exists(pointerPath(dir)) || exists(basePath(dir)+".restaurando") {
		t.Error("queda el apunte o el temporal: el sidecar no abriría la base")
	}
	if ids(t, basePath(dir)) != current || len(setAside(t, dir)) != 0 {
		t.Error("se tocó la base actual")
	}
}

func TestCopiaDeOtraCuenta(t *testing.T) {
	dir, old, _ := copied(t)
	db := openDB(t, basePath(dir))
	run(t, db, "UPDATE app_metadata SET value=? WHERE key='account_epoch'", epochB)
	must(t, db.Close())
	current := ids(t, basePath(dir))
	ask(t, dir)
	restored, err := restore(t, dir, backup.Hooks{})
	assertRejected(t, dir, current, restored, err, backup.ErrOtherAccount)
	if ids(t, copyPath(dir)) != old {
		t.Error("se perdió la copia")
	}
}

func TestCopiaQueNoVale(t *testing.T) {
	spoil := map[string]func(t *testing.T, dir string){
		"dañada": func(t *testing.T, dir string) { damage(t, copyPath(dir)) },
		"vacía":  func(t *testing.T, dir string) { must(t, os.WriteFile(copyPath(dir), nil, 0600)) },
		"basura": func(t *testing.T, dir string) {
			must(t, os.WriteFile(copyPath(dir), bytes.Repeat([]byte{0x9E}, 8192), 0600))
		},
		"sin copia": func(t *testing.T, dir string) {
			must(t, os.RemoveAll(filepath.Join(dir, "copia")))
		},
	}
	for name, arrange := range spoil {
		t.Run(name, func(t *testing.T) {
			dir, _, current := copied(t)
			arrange(t, dir)
			ask(t, dir)
			restored, err := restore(t, dir, backup.Hooks{})
			assertRejected(t, dir, current, restored, err, backup.ErrBackup)
		})
	}
}

func TestRestaurarConOtraClaveNoTocaNada(t *testing.T) {
	dir, _, _ := copied(t)
	ask(t, dir)
	before := files(t, dir)
	restored, err := backup.Restore(t.Context(), dir, otherMaster(), backup.Hooks{})
	assertSafeError(t, dir, err)
	if restored || !errors.Is(err, securedb.ErrKey) {
		t.Fatalf("restaurada=%v error=%v", restored, err)
	}
	// D6: sin apunte, la petición se borra para no repetir el error en bucle.
	if exists(requestPath(dir)) {
		t.Error("la petición sigue")
	}
	delete(before, strings.TrimPrefix(requestPath(dir), dir))
	assertSameFiles(t, before, files(t, dir))
}

func TestRestaurarSinEspacio(t *testing.T) {
	dir, old, current := copied(t)
	ask(t, dir)
	restored, err := restore(t, dir, backup.Hooks{FreeBytes: func(string) (uint64, error) { return 1, nil }})
	assertRejected(t, dir, current, restored, err, securedb.ErrNoSpace)
	if ids(t, copyPath(dir)) != old {
		t.Error("se perdió la copia")
	}
}

// Un fallo antes de mover nada borra la petición; después, el arranque siguiente
// termina o deshace.
func TestErrorEnCadaPasoDeRestore(t *testing.T) {
	for _, step := range restoreSteps {
		t.Run(step, func(t *testing.T) {
			dir, old, current := copied(t)
			ask(t, dir)
			restored, err := restore(t, dir, failAt(step, errors.New("corte")))
			if step == "activate" || step == "clear-request" {
				if !errors.Is(err, backup.ErrBackup) {
					t.Fatalf("error=%v", err)
				}
			} else {
				assertRejected(t, dir, current, restored, err, backup.ErrBackup)
				if ids(t, copyPath(dir)) != old {
					t.Error("se perdió la copia")
				}
			}
			assertRestoreCut(t, dir, old, current)
		})
	}
}

// assertRestoreCut exige que tras el corte exista una base completa, que Ensure
// no cree nada a medias y que el arranque siguiente complete o deshaga.
func assertRestoreCut(t testing.TB, dir, old, current string) {
	t.Helper()
	whole := func() (hasCurrent bool) {
		for _, path := range append(setAside(t, dir), basePath(dir)) {
			if exists(path) && ids(t, path) == current {
				return true
			}
		}
		return false
	}
	if !whole() {
		t.Fatal("tras el corte no queda la base actual completa")
	}
	_, err := restore(t, dir, backup.Hooks{})
	must(t, err)
	if exists(requestPath(dir)) {
		// Si el corte deshizo la operación, la petición no puede quedar colgada.
		t.Error("la petición sigue tras el segundo arranque")
	}
	got := ids(t, basePath(dir))
	if got != old && got != current {
		t.Fatalf("base %q", got)
	}
	if !whole() || ids(t, copyPath(dir)) != old || exists(basePath(dir)+".restaurando") || exists(pointerPath(dir)) {
		t.Error("se perdió la base anterior, la copia o quedó el temporal")
	}
	before := files(t, dir)
	restored, err := restore(t, dir, backup.Hooks{})
	must(t, err)
	if restored {
		t.Error("el tercer arranque restauró otra vez")
	}
	assertSameFiles(t, before, files(t, dir))
}

// Entre apartar y activar no hay chats.db: Ensure no debe crearla ni copiar.
func TestEnsureDuranteUnaRestauracionCortada(t *testing.T) {
	dir, old, current := copied(t)
	ask(t, dir)
	if _, err := restore(t, dir, failAt("activate", errors.New("corte"))); err == nil {
		t.Fatal("se ignoró el error del paso")
	}
	if exists(basePath(dir)) {
		t.Fatal("en el paso activate la base actual ya debía estar apartada")
	}
	made, _ := ensure(t, dir, backup.Hooks{})
	if made || exists(basePath(dir)) || ids(t, copyPath(dir)) != old {
		t.Fatal("Ensure creó una base o tocó la copia con la restauración a medias")
	}
	assertRestoreCut(t, dir, old, current)
}
