package backup_test

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"whatsapp-app/sidecar/internal/backup"
	"whatsapp-app/sidecar/internal/securedb"
)

var junk = bytes.Repeat([]byte{0x9E}, 64<<10)

const aside = "antes-de-restaurar-20260101T000000Z"

// D1: si tampoco la marcha atrás puede mover, se conserva todo y no se abre.
func TestD1FalloTambienEnLaMarchaAtras(t *testing.T) {
	dir, _, current := prepRestore(t, true)
	moved, broken := false, false
	backup.SetProbe(func(op, path string) error {
		switch {
		case op == "despues-renombrar" && path == basePath(dir):
			moved = true
		case moved && op == "antes-sync":
			broken = true
			return errors.New("disco")
		case broken && op == "antes-renombrar":
			return errors.New("disco")
		}
		return nil
	})
	defer backup.SetProbe(nil)
	_, err := backup.Restore(context.Background(), dir, master(), backup.Hooks{})
	backup.SetProbe(nil)
	if !moved || !errors.Is(err, backup.ErrBackup) {
		t.Fatalf("apartada=%v error=%v", moved, err)
	}
	if !exists(pointerPath(dir)) || !exists(requestPath(dir)) || !exists(basePath(dir)+".restaurando") {
		t.Error("se borró el apunte, la petición o el temporal sin deshacer")
	}
	if exists(basePath(dir)) && ids(t, basePath(dir)) != current {
		t.Error("quedó una base incompleta como activa")
	}
}

// D2: un apunte ilegible con la base entera y nada suelto se descarta.
func TestD2ApunteIlegibleConBaseEntera(t *testing.T) {
	for name, raw := range map[string]string{"vacío": "", "truncado": `{"folder":"antes-de-re`} {
		t.Run(name, func(t *testing.T) {
			dir, _, current := copied(t)
			ask(t, dir)
			must(t, os.WriteFile(pointerPath(dir), []byte(raw), 0600))
			restored, err := backup.Restore(context.Background(), dir, master(), backup.Hooks{})
			if restored || errors.Is(err, securedb.ErrKey) {
				t.Fatalf("restaurada=%v error=%v", restored, err)
			}
			if exists(pointerPath(dir)) || exists(requestPath(dir)) {
				t.Fatalf("sigue el apunte o la petición (%v): bloqueo en cada arranque", err)
			}
			if ids(t, basePath(dir)) != current {
				t.Error("cambió la base")
			}
		})
	}
}

// D2: con dudas no se toca nada.
func TestD2ApunteIlegibleConDudasNoTocaNada(t *testing.T) {
	cases := map[string]func(t *testing.T, dir string){
		"sin chats.db": func(t *testing.T, dir string) {
			must(t, os.Mkdir(filepath.Join(dir, aside), 0700))
			must(t, os.Rename(basePath(dir), filepath.Join(dir, aside, "chats.db")))
		},
		"WAL suelto en una carpeta apartada": func(t *testing.T, dir string) {
			must(t, os.Mkdir(filepath.Join(dir, aside), 0700))
			must(t, os.WriteFile(filepath.Join(dir, aside, "chats.db-wal"), junk, 0600))
		},
	}
	for name, arrange := range cases {
		t.Run(name, func(t *testing.T) {
			dir, _, _ := copied(t)
			ask(t, dir)
			arrange(t, dir)
			must(t, os.WriteFile(pointerPath(dir), nil, 0600))
			before := files(t, dir)
			_, err := backup.Restore(context.Background(), dir, master(), backup.Hooks{})
			if !errors.Is(err, backup.ErrBackup) {
				t.Errorf("error=%v", err)
			}
			assertSameFiles(t, before, files(t, dir))
		})
	}
}

// D4: un error pasajero al leer la base no es una base dañada.
func TestD4ErrorPasajeroRechazaSinApartar(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("como root los permisos no impiden leer")
	}
	dir, _, _ := copied(t)
	mark(t, dir, epochA)
	ask(t, dir)
	want, err := os.ReadFile(basePath(dir))
	must(t, err)
	must(t, os.Chmod(basePath(dir), 0))
	t.Cleanup(func() { _ = os.Chmod(basePath(dir), 0600) })
	// Hoy solo lo frena que tampoco puede sincronizar el archivo al apartarlo:
	// el rechazo tiene que llegar antes de ese paso.
	reached := false
	restored, _ := backup.Restore(context.Background(), dir, master(), backup.Hooks{Step: func(s string) error {
		reached = reached || s == "set-aside"
		return nil
	}})
	if restored || reached || len(setAside(t, dir)) != 0 || exists(pointerPath(dir)) {
		t.Fatalf("restaurada=%v llegó a apartar=%v: la base solo no se podía leer", restored, reached)
	}
	must(t, os.Chmod(basePath(dir), 0600))
	got, err := os.ReadFile(basePath(dir))
	must(t, err)
	if !bytes.Equal(got, want) {
		t.Error("cambió la base")
	}
}

// D6: sin copia utilizable se rechaza; no se pide la clave.
func TestD6CopiaAusenteOVaciaConBaseDañada(t *testing.T) {
	for name, spoil := range map[string]func(dir string) error{
		"ausente": func(dir string) error { return os.Remove(copyPath(dir)) },
		"vacía":   func(dir string) error { return os.WriteFile(copyPath(dir), nil, 0600) },
	} {
		t.Run(name, func(t *testing.T) {
			dir, _, _ := copied(t)
			mark(t, dir, epochA)
			must(t, os.WriteFile(basePath(dir), junk, 0600))
			must(t, spoil(dir))
			ask(t, dir)
			restored, err := backup.Restore(context.Background(), dir, master(), backup.Hooks{})
			if restored || errors.Is(err, securedb.ErrKey) || exists(requestPath(dir)) {
				t.Errorf("restaurada=%v error=%v petición=%v", restored, err, exists(requestPath(dir)))
			}
			if len(setAside(t, dir)) != 0 {
				t.Error("se apartó la base")
			}
		})
	}
}

func TestD6NingunaAbreBorraLaPeticionSalvoConApunte(t *testing.T) {
	for _, pointer := range []bool{false, true} {
		name := map[bool]string{false: "sin apunte", true: "con apunte"}[pointer]
		t.Run(name, func(t *testing.T) {
			dir, _, _ := copied(t)
			must(t, os.WriteFile(basePath(dir), junk, 0600))
			must(t, os.WriteFile(copyPath(dir), junk, 0600))
			ask(t, dir)
			if pointer {
				must(t, os.WriteFile(pointerPath(dir), []byte(`{"folder":"`+aside+`"}`), 0600))
			}
			before := files(t, dir)
			_, err := backup.Restore(context.Background(), dir, master(), backup.Hooks{})
			if !errors.Is(err, securedb.ErrKey) {
				t.Fatalf("error=%v", err)
			}
			if !pointer {
				if exists(requestPath(dir)) {
					t.Error("la petición sigue: bucle de error de clave")
				}
				delete(before, string(filepath.Separator)+filepath.Join("copia", "restaurar"))
			}
			assertSameFiles(t, before, files(t, dir))
		})
	}
}

// D7: info.json dice de qué cuenta es y Status solo ofrece la de la actual.
func TestD7StatusSoloOfreceLaCuentaActual(t *testing.T) {
	dir, _, _ := copied(t)
	raw, err := os.ReadFile(infoPath(dir))
	must(t, err)
	var info map[string]any
	must(t, json.Unmarshal(raw, &info))
	if info["account"] != epochA {
		t.Errorf("info.json account = %v", info["account"])
	}
	for _, c := range []struct {
		name, account string
		want          bool
	}{{"sin cuenta-actual", "", false}, {"otra cuenta", epochB, false}, {"la misma", epochA, true}} {
		_ = os.Remove(accountPath(dir))
		if c.account != "" {
			mark(t, dir, c.account)
		}
		got, err := backup.Status(dir)
		must(t, err)
		if (got != nil) != c.want {
			t.Errorf("%s: Status=%+v", c.name, got)
		}
		if got != nil && got.Account != epochA {
			t.Errorf("Status.Account=%q", got.Account)
		}
	}
	if !exists(copyPath(dir)) {
		t.Error("la copia de otra cuenta se borró")
	}
}

func queryText(t testing.TB, path, query string) (out string) {
	t.Helper()
	db, err := securedb.Open(path, chatsKey(), securedb.Options{MaxConns: 1})
	must(t, err)
	defer db.Close()
	if err := db.QueryRow(query).Scan(&out); err != nil && !errors.Is(err, sql.ErrNoRows) {
		t.Fatal(err)
	}
	return out
}

// D8: la primera copia tiene época aunque la base de origen no la tuviera.
func TestD8EnsureCreaLaEpocaAntesDeCopiar(t *testing.T) {
	const epochQuery = "SELECT value FROM app_metadata WHERE key='account_epoch'"
	for name, strip := range map[string]string{
		"sin época":        "DELETE FROM app_metadata",
		"sin app_metadata": "DROP TABLE app_metadata",
	} {
		t.Run(name, func(t *testing.T) {
			dir := newDir(t)
			newBase(t, dir, epochA, 20)
			db := openDB(t, basePath(dir))
			run(t, db, strip)
			must(t, db.Close())
			mustEnsure(t, dir)
			source := queryText(t, basePath(dir), epochQuery)
			if source == "" || queryText(t, copyPath(dir), epochQuery) != source {
				t.Fatalf("época en origen %q y en la copia %q", source, queryText(t, copyPath(dir), epochQuery))
			}
			if n := queryText(t, basePath(dir), "SELECT count(*) FROM messages"); n != "20" {
				t.Errorf("mensajes en el origen: %s", n)
			}
			mark(t, dir, source)
			ask(t, dir)
			restored, err := restore(t, dir, backup.Hooks{})
			must(t, err)
			if !restored {
				t.Error("la primera copia no se puede restaurar")
			}
		})
	}
}

// D9: con copia/sin-copia, Ensure no copia ni da la copia por hecha.
func TestD9EnsureConSinCopia(t *testing.T) {
	dir, old, _ := withOldCopy(t)
	damage(t, basePath(dir))
	skip := filepath.Join(dir, "copia", "sin-copia")
	must(t, os.WriteFile(skip, nil, 0600))
	before := files(t, dir)
	made, err := backup.Ensure(context.Background(), dir, master(), backup.Hooks{})
	if made || err != nil {
		t.Fatalf("copia=%v error=%v", made, err)
	}
	assertSameFiles(t, before, files(t, dir))
	if ids(t, copyPath(dir)) != old {
		t.Error("cambió la copia anterior")
	}
}

func TestD9FinishSkipEscribeLaGeneracion(t *testing.T) {
	dir, _, _ := withOldCopy(t)
	skip := filepath.Join(dir, "copia", "sin-copia")
	must(t, os.WriteFile(skip, nil, 0600))
	must(t, backup.FinishSkip(dir))
	if generation(t, dir) != "2" || exists(skip) {
		t.Errorf("generación %q, sin-copia sigue=%v", generation(t, dir), exists(skip))
	}
}

// D11: se exige lo mismo que securedb.CheckSpace (base más WAL).
func TestD11EspacioComoCheckSpace(t *testing.T) {
	free := func(n int64) backup.Hooks {
		return backup.Hooks{FreeBytes: func(string) (uint64, error) { return uint64(n), nil }}
	}
	size := func(path string) int64 {
		info, err := os.Stat(path)
		if err != nil {
			return 0
		}
		return info.Size()
	}
	dir := newDir(t)
	newBase(t, dir, epochA, 600)
	leaveWAL(t, dir, "zz")
	need := size(basePath(dir)) + size(basePath(dir)+"-wal")
	if _, err := ensure(t, dir, free(need-1)); !errors.Is(err, securedb.ErrNoSpace) {
		t.Fatalf("Ensure con un byte menos: %v", err)
	}
	made, err := ensure(t, dir, free(need))
	if !made || err != nil {
		t.Fatalf("Ensure con lo justo: %v %v", made, err)
	}
	mark(t, dir, epochA)
	ask(t, dir)
	if _, err := restore(t, dir, free(size(copyPath(dir))-1)); !errors.Is(err, securedb.ErrNoSpace) {
		t.Errorf("Restore con un byte menos: %v", err)
	}
}

// D12: sin temporal y con la base anterior en su sitio no se ha restaurado nada.
func TestD12NoDiceHechoSiNoSeRestauro(t *testing.T) {
	for name, temp := range map[string][]byte{"sin temporal": nil, "temporal que no vale": junk} {
		t.Run(name, func(t *testing.T) {
			dir, _, current := copied(t)
			ask(t, dir)
			must(t, os.Mkdir(filepath.Join(dir, aside), 0700))
			must(t, os.WriteFile(pointerPath(dir), []byte(`{"folder":"`+aside+`"}`), 0600))
			if temp != nil {
				must(t, os.WriteFile(basePath(dir)+".restaurando", temp, 0600))
			}
			restored, err := restore(t, dir, backup.Hooks{})
			if restored {
				t.Errorf("dice restaurada (error=%v)", err)
			}
			if ids(t, basePath(dir)) != current {
				t.Error("cambió la base")
			}
		})
	}
}

func TestD12GeneracionIlegibleNoPisaLaCopia(t *testing.T) {
	dir, old, _ := copied(t)
	mark(t, dir, epochA)
	must(t, os.WriteFile(genPath(dir), []byte("\x00??"), 0600))
	_, err := ensure(t, dir, backup.Hooks{})
	must(t, err)
	if got := ids(t, copyPath(dir)); got != old {
		t.Errorf("la copia válida se sustituyó: %q", got)
	}
}

func TestD12CopiaComoEnlaceSeRechazaAlLeer(t *testing.T) {
	dir, _, current := copied(t)
	mark(t, dir, epochA)
	ask(t, dir)
	outside := filepath.Join(t.TempDir(), "fuera")
	must(t, os.Rename(filepath.Join(dir, "copia"), outside))
	must(t, os.Symlink(outside, filepath.Join(dir, "copia")))
	if info, _ := backup.Status(dir); info != nil {
		t.Error("Status lee a través del enlace")
	}
	restored, _ := backup.Restore(context.Background(), dir, master(), backup.Hooks{})
	if restored || ids(t, basePath(dir)) != current {
		t.Error("se restauró a través del enlace")
	}
}
