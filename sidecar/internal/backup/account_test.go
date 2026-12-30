package backup_test

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"whatsapp-app/sidecar/internal/backup"
	"whatsapp-app/sidecar/internal/securedb"
)

func mark(t testing.TB, dir, epoch string) {
	t.Helper()
	err := backup.MarkAccount(dir, epoch)
	assertSafeError(t, dir, err)
	must(t, err)
}

func TestMarkAccountGuardaSoloLaEpoca(t *testing.T) {
	dir := newDir(t)
	for _, epoch := range []string{epochA, epochB, epochB} {
		mark(t, dir, epoch)
		raw, err := os.ReadFile(accountPath(dir))
		must(t, err)
		if strings.TrimSpace(string(raw)) != epoch {
			t.Errorf("cuenta-actual: %q", raw)
		}
		info, err := os.Stat(accountPath(dir))
		must(t, err)
		if info.Mode().Perm() != 0600 {
			t.Errorf("permisos %o", info.Mode().Perm())
		}
	}
}

// Con la base legible manda su época, no la de cuenta-actual.
func TestLaBaseLegibleMandaSobreCuentaActual(t *testing.T) {
	t.Run("misma cuenta", func(t *testing.T) {
		dir, old, _ := copied(t)
		mark(t, dir, epochB)
		ask(t, dir)
		restored, err := restore(t, dir, backup.Hooks{})
		must(t, err)
		if !restored || ids(t, basePath(dir)) != old {
			t.Error("no se restauró")
		}
	})
	t.Run("otra cuenta", func(t *testing.T) {
		dir, _, _ := copied(t)
		db := openDB(t, basePath(dir))
		run(t, db, "UPDATE app_metadata SET value=?", epochB)
		must(t, db.Close())
		current := ids(t, basePath(dir))
		mark(t, dir, epochA)
		ask(t, dir)
		restored, err := restore(t, dir, backup.Hooks{})
		assertRejected(t, dir, current, restored, err, backup.ErrOtherAccount)
	})
}

// spoilBase estropea la base actual: en una zona intermedia o entera, en cuyo
// caso no se distingue de otra clave salvo porque la copia sí abre.
var spoilBase = map[string]func(t testing.TB, path string){
	"zona intermedia": damage,
	"ilegible": func(t testing.TB, path string) {
		info, err := os.Stat(path)
		must(t, err)
		must(t, os.WriteFile(path, bytes.Repeat([]byte{0x9E}, int(info.Size())), 0600))
	},
}

func TestBaseDañadaDeLaMismaCuentaSeRestaura(t *testing.T) {
	for name, spoil := range spoilBase {
		t.Run(name, func(t *testing.T) {
			dir, old, _ := copied(t)
			mark(t, dir, epochA)
			spoil(t, basePath(dir))
			broken, err := os.ReadFile(basePath(dir))
			must(t, err)
			ask(t, dir)
			restored, err := restore(t, dir, backup.Hooks{})
			must(t, err)
			if !restored || ids(t, basePath(dir)) != old {
				t.Fatal("no se restauró la copia")
			}
			aside := setAside(t, dir)
			if len(aside) != 1 {
				t.Fatalf("apartadas: %d", len(aside))
			}
			kept, err := os.ReadFile(aside[0])
			must(t, err)
			if !bytes.Equal(kept, broken) {
				t.Error("los bytes dañados no se conservaron")
			}
		})
	}
}

func TestBaseIlegibleSinMismaCuentaNoSeMueve(t *testing.T) {
	for name, epoch := range map[string]string{"otra cuenta": epochB, "sin cuenta-actual": ""} {
		t.Run(name, func(t *testing.T) {
			dir, old, _ := copied(t)
			if epoch != "" {
				mark(t, dir, epoch)
			}
			spoilBase["ilegible"](t, basePath(dir))
			ask(t, dir)
			before := files(t, dir)
			delete(before, strings.TrimPrefix(requestPath(dir), dir))
			restored, err := restore(t, dir, backup.Hooks{})
			if restored || !errors.Is(err, backup.ErrOtherAccount) {
				t.Fatalf("restaurada=%v error=%v", restored, err)
			}
			assertSameFiles(t, before, files(t, dir))
			if len(setAside(t, dir)) != 0 || ids(t, copyPath(dir)) != old {
				t.Error("se apartó la base o se perdió la copia")
			}
		})
	}
}

func dropEpoch(t testing.TB, dir string) {
	t.Helper()
	db := openDB(t, basePath(dir))
	run(t, db, "DELETE FROM app_metadata WHERE key='account_epoch'")
	must(t, db.Close())
}

func TestEpocaAusenteEsOtraCuenta(t *testing.T) {
	for name, c := range map[string]struct{ inCopy, inCurrent bool }{
		"falta en la copia":  {false, true},
		"falta en lo actual": {true, false},
		"falta en las dos":   {false, false},
	} {
		t.Run(name, func(t *testing.T) {
			dir := newDir(t)
			newBase(t, dir, epochA, 600)
			mustEnsure(t, dir)
			// D8: Ensure ya no produce copias sin época; se quita después.
			if !c.inCopy {
				db, err := securedb.Open(copyPath(dir), chatsKey(), securedb.Options{MaxConns: 1})
				must(t, err)
				run(t, db, "DELETE FROM app_metadata WHERE key='account_epoch'")
				must(t, db.Close())
			}
			if !c.inCurrent {
				dropEpoch(t, dir)
			}
			ask(t, dir)
			before := files(t, dir)
			delete(before, strings.TrimPrefix(requestPath(dir), dir))
			restored, err := restore(t, dir, backup.Hooks{})
			if restored || !errors.Is(err, backup.ErrOtherAccount) {
				t.Fatalf("restaurada=%v error=%v", restored, err)
			}
			assertSameFiles(t, before, files(t, dir))
		})
	}
}

// decoys crea carpetas apartadas de operaciones anteriores, con nombres que
// ordenan antes y después de cualquier marca actual.
func decoys(t testing.TB, dir string) map[string][32]byte {
	t.Helper()
	all := map[string][32]byte{}
	for name, epoch := range map[string]string{
		"antes-de-restaurar-00000101T000000Z": epochB,
		"antes-de-restaurar-20200101T000000Z": epochA,
		"antes-de-restaurar-99991231T235959Z": epochB,
	} {
		folder := filepath.Join(dir, name)
		must(t, os.MkdirAll(folder, 0700))
		newBase(t, folder, epoch, 3)
		for file, sum := range files(t, folder) {
			all[name+file] = sum
		}
	}
	return all
}

func assertDecoys(t testing.TB, dir string, want map[string][32]byte) {
	t.Helper()
	got := files(t, dir)
	for name, sum := range want {
		if got[string(filepath.Separator)+name] != sum {
			t.Errorf("cambió o se movió %s", name)
		}
	}
}

// cutBeforeActivate deja la base apartada y sin activar la copia, habiendo ya
// carpetas antiguas.
func cutBeforeActivate(t testing.TB) (dir, old, current string, others map[string][32]byte) {
	t.Helper()
	dir, old, current = copied(t)
	others = decoys(t, dir)
	ask(t, dir)
	if _, err := restore(t, dir, failAt("activate", errors.New("corte"))); !errors.Is(err, backup.ErrBackup) {
		t.Fatalf("error=%v", err)
	}
	if exists(basePath(dir)) || !exists(pointerPath(dir)) || !exists(requestPath(dir)) {
		t.Fatal("tras apartar deben quedar la petición y el apunte, sin chats.db")
	}
	return dir, old, current, others
}

func TestCorteUsaLaCarpetaDeEstaOperacion(t *testing.T) {
	dir, old, current, others := cutBeforeActivate(t)
	_, err := restore(t, dir, backup.Hooks{})
	must(t, err)
	got := ids(t, basePath(dir))
	if got != old && got != current {
		t.Fatalf("base %q: se usó una carpeta antigua", got)
	}
	if got == old {
		kept := false
		for _, path := range setAside(t, dir) {
			kept = kept || ids(t, path) == current
		}
		if !kept {
			t.Error("se perdió la base de esta operación")
		}
	}
	assertDecoys(t, dir, others)
	if exists(requestPath(dir)) || exists(pointerPath(dir)) {
		t.Error("queda la petición o el apunte")
	}
}

// Sin copia que activar solo cabe deshacer con la carpeta de esta operación.
func TestCorteSinCopiaNoRecuperaUnaCarpetaAntigua(t *testing.T) {
	dir, _, current, others := cutBeforeActivate(t)
	_ = os.Remove(copyPath(dir))
	_ = os.Remove(basePath(dir) + ".restaurando")
	restored, err := restore(t, dir, backup.Hooks{})
	if restored {
		t.Fatal("dice restaurada sin copia")
	}
	must(t, err)
	if got := ids(t, basePath(dir)); got != current {
		t.Fatalf("base %q, se esperaba la de esta operación", got)
	}
	assertDecoys(t, dir, others)
}
