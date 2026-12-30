package waclient

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
	_ "unsafe"

	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/backup"
	"whatsapp-app/sidecar/internal/securedb"
)

// El punto de inyección es privado en backup y nil fuera de las pruebas.
//
//go:linkname backupProbe whatsapp-app/sidecar/internal/backup.probe
var backupProbe func(op, path string) error

func setProbe(t *testing.T, f func(op, path string) error) {
	backupProbe = f
	t.Cleanup(func() { backupProbe = nil })
}

func fixOpen(dir string) (*Client, error) {
	return OpenWithKey(dir, filepath.Join(dir, "media-cache"), masterKey(), func(string, any) {})
}

func fixDB(t *testing.T, path string) *sql.DB {
	t.Helper()
	db, err := securedb.Open(path, masterKey().Derive("chats.db"), securedb.Options{WAL: true, MaxConns: 1})
	if err != nil {
		t.Fatal(err)
	}
	return db
}

func fixExec(t *testing.T, db *sql.DB, query string, args ...any) {
	t.Helper()
	if _, err := db.Exec(query, args...); err != nil {
		t.Fatal(err)
	}
}

func addChats(t *testing.T, db *sql.DB, from, to int) {
	t.Helper()
	for i := from; i <= to; i++ {
		jid := fmt.Sprintf("%d@s.whatsapp.net", i)
		fixExec(t, db, "INSERT INTO chats VALUES(?,?)", jid, []byte(`{"jid":"`+jid+`","name":"inventado","kind":"direct"}`))
	}
}

// countChats lee un clon de la base y su WAL sin tocar los originales.
func countChats(t *testing.T, path string) (n int) {
	t.Helper()
	clone := filepath.Join(t.TempDir(), "clon.db")
	for _, suffix := range []string{"", "-wal"} {
		if raw, err := os.ReadFile(path + suffix); err == nil {
			if err := os.WriteFile(clone+suffix, raw, 0600); err != nil {
				t.Fatal(err)
			}
		}
	}
	db := fixDB(t, clone)
	defer db.Close()
	if err := db.QueryRow("SELECT count(*) FROM chats").Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// prepareRestore deja una copia con 3 chats, una base actual con 5 y la petición.
func prepareRestore(t *testing.T, wal bool) string {
	t.Helper()
	dir := t.TempDir()
	openEncryptedClient(t, dir).Close()
	base := filepath.Join(dir, "chats.db")
	db := fixDB(t, base)
	addChats(t, db, 1, 3)
	db.Close()
	if err := os.WriteFile(filepath.Join(dir, "data-generation"), []byte("1"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := backup.Ensure(context.Background(), dir, masterKey(), backup.Hooks{}); err != nil {
		t.Fatal(err)
	}
	db = fixDB(t, base)
	if wal {
		fixExec(t, db, "PRAGMA wal_autocheckpoint=0")
	}
	addChats(t, db, 4, 5)
	saved := map[string][]byte{}
	if wal {
		for _, s := range []string{"", "-wal"} {
			raw, err := os.ReadFile(base + s)
			if err != nil || len(raw) == 0 {
				t.Fatalf("sin WAL pendiente: %v", err)
			}
			saved[s] = raw
		}
	}
	db.Close()
	if wal {
		_ = os.Remove(base + "-shm")
		for s, raw := range saved {
			if err := os.WriteFile(base+s, raw, 0600); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := backup.RequestRestore(dir); err != nil {
		t.Fatal(err)
	}
	return dir
}

// assertNoLoss: o está la base de 5, o la copia de 3 con las 5 apartadas.
func assertNoLoss(t *testing.T, dir string, c *Client) {
	t.Helper()
	got := countChats(t, filepath.Join(dir, "chats.db"))
	if got == 5 && c.RestoreOutcome() != "done" {
		return
	}
	folders, _ := filepath.Glob(filepath.Join(dir, "antes-de-restaurar-*", "chats.db"))
	for _, path := range folders {
		if got == 3 && c.RestoreOutcome() == "done" && countChats(t, path) == 5 {
			return
		}
	}
	t.Errorf("abrió con %d chats, restore=%q: había 5", got, c.RestoreOutcome())
}

// setAsideSyncs localiza las sincronizaciones hechas tras apartar cada archivo.
func setAsideSyncs(t *testing.T, wal bool) []int {
	t.Helper()
	dir := prepareRestore(t, wal)
	var found []int
	n, moving := 0, false
	setProbe(t, func(op, path string) error {
		n++
		switch {
		case op == "despues-renombrar" && path == filepath.Join(dir, "chats.db"):
			moving = true
		case op == "antes-renombrar" && strings.HasSuffix(path, ".restaurando"):
			moving = false
		case op == "antes-sync" && moving:
			found = append(found, n)
		}
		return nil
	})
	c, err := fixOpen(dir)
	backupProbe = nil
	if err != nil {
		t.Fatal(err)
	}
	c.Close()
	if len(found) == 0 {
		t.Fatal("no se vio ninguna sincronización al apartar")
	}
	return found
}

// D1: fallo de sincronización tras cada renombrado, de extremo a extremo.
func TestD1FalloDeSincronizacionAlApartar(t *testing.T) {
	for _, wal := range []bool{false, true} {
		points := setAsideSyncs(t, wal)
		for _, mode := range []string{"una vez", "persistente", "tambien al deshacer"} {
			for i, at := range points {
				// Con -short, los fallos persistentes solo en el primer y último punto.
				if testing.Short() && mode != "una vez" && i != 0 && i != len(points)-1 {
					continue
				}
				t.Run(fmt.Sprintf("wal=%v/%s/%d", wal, mode, i+1), func(t *testing.T) {
					dir := prepareRestore(t, wal)
					n := 0
					setProbe(t, func(op, path string) error {
						n++
						hit := n == at && op == "antes-sync" ||
							mode == "persistente" && n > at && op == "antes-sync" ||
							mode == "tambien al deshacer" && n > at && op == "antes-renombrar"
						if hit {
							return errors.New("disco")
						}
						return nil
					})
					c, err := fixOpen(dir)
					backupProbe = nil
					if mode != "una vez" {
						if err == nil {
							defer c.Close()
							assertNoLoss(t, dir, c)
							t.Fatal("abrió sin poder confirmar la marcha atrás")
						}
						if !errors.Is(err, backup.ErrBackup) {
							t.Errorf("error=%v", err)
						}
						for _, name := range []string{"copia/restaurando.json", "copia/restaurar", "chats.db.restaurando"} {
							if _, err := os.Lstat(filepath.Join(dir, name)); err != nil {
								t.Errorf("no se conservó %s", name)
							}
						}
					}
					if err != nil {
						base := filepath.Join(dir, "chats.db")
						if _, e := os.Lstat(base); e == nil && countChats(t, base) < 3 {
							t.Error("quedó una base nueva vacía")
						}
						if c, err = fixOpen(dir); err != nil {
							t.Fatalf("el arranque siguiente no se recupera: %v", err)
						}
					}
					defer c.Close()
					assertNoLoss(t, dir, c)
				})
			}
		}
	}
}

// failWrites simula disco lleno al crear o escribir los archivos con ese nombre.
func failWrites(t *testing.T, name string) {
	setProbe(t, func(op, path string) error {
		if (op == "antes-crear" || op == "antes-escribir") && strings.Contains(filepath.Base(path), name) {
			return syscall.ENOSPC
		}
		return nil
	})
}

// D3: ni cuenta-actual ni data-generation impiden abrir.
func TestD3DiscoLlenoAlEscribirCuentaActual(t *testing.T) {
	dir := t.TempDir()
	openEncryptedClient(t, dir).Close()
	account := filepath.Join(dir, "cuenta-actual")
	if err := os.WriteFile(account, []byte("cuenta-inventada-vieja"), 0600); err != nil {
		t.Fatal(err)
	}
	failWrites(t, "cuenta-actual")
	c, err := fixOpen(dir)
	if err != nil {
		t.Fatalf("la app no abre: %v", err)
	}
	defer c.Close()
	if epoch, err := c.AccountEpoch(); err != nil || epoch == "" {
		t.Errorf("AccountEpoch: %q %v", epoch, err)
	}
	if raw, err := os.ReadFile(account); err == nil && string(raw) == "cuenta-inventada-vieja" {
		t.Error("quedó la cuenta antigua")
	}
}

func TestD3DiscoLlenoAlEscribirLaGeneracion(t *testing.T) {
	failWrites(t, "data-generation")
	c, err := fixOpen(t.TempDir())
	if err != nil {
		t.Fatalf("una instalación nueva no abre: %v", err)
	}
	c.Close()
}

func TestD3NoReescribeLoQueNoCambia(t *testing.T) {
	dir := t.TempDir()
	openEncryptedClient(t, dir).Close()
	var writes []string
	setProbe(t, func(op, path string) error {
		if op == "antes-crear" {
			writes = append(writes, filepath.Base(path))
		}
		return nil
	})
	c := openEncryptedClient(t, dir)
	defer c.Close()
	if _, err := c.AccountEpoch(); err != nil {
		t.Fatal(err)
	}
	if len(writes) != 0 {
		t.Errorf("se reescribió sin cambios: %v", writes)
	}
}

func assertNoAccount(t *testing.T, dir string) {
	t.Helper()
	if _, err := os.Lstat(filepath.Join(dir, "cuenta-actual")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("cuenta-actual sigue tras borrar la cuenta: %v", err)
	}
}

// D4: todo borrado de cuenta borra cuenta-actual.
func TestD4BorrarLaCuentaBorraCuentaActual(t *testing.T) {
	t.Run("remoto", func(t *testing.T) {
		dir := t.TempDir()
		c := loggedInClient(t, dir)
		if err := c.remoteLogout(); err != nil {
			t.Fatal(err)
		}
		assertNoAccount(t, dir)
	})
	t.Run("persona", func(t *testing.T) {
		dir := t.TempDir()
		c := loggedInClient(t, dir)
		if err := c.logout(time.Second); err != nil {
			t.Fatal(err)
		}
		assertNoAccount(t, dir)
	})
}

func TestD4VincularCreaYMarcaLaEpoca(t *testing.T) {
	dir := t.TempDir()
	c := loggedInClient(t, dir)
	if err := c.remoteLogout(); err != nil {
		t.Fatal(err)
	}
	c.client = &fakeConnection{hasSession: true}
	c.onConnectionEvent(c.eventEpoch, &events.PairSuccess{})
	raw, err := os.ReadFile(filepath.Join(dir, "cuenta-actual"))
	c.Close()
	db := fixDB(t, filepath.Join(dir, "chats.db"))
	defer db.Close()
	var epoch string
	_ = db.QueryRow("SELECT value FROM app_metadata WHERE key='account_epoch'").Scan(&epoch)
	if err != nil || epoch == "" || string(raw) != epoch {
		t.Errorf("época %q, cuenta-actual %q (%v)", epoch, raw, err)
	}
}

// D4, D7: cuenta A, desvinculación remota, cuenta B dañada: A no vuelve.
func TestD4CopiaDeANoSeRestauraSobreB(t *testing.T) {
	for _, paired := range []bool{true, false} {
		t.Run(fmt.Sprintf("vinculada=%v", paired), func(t *testing.T) {
			dir := prepareRestore(t, false)
			_ = os.Remove(filepath.Join(dir, "copia", "restaurar"))
			c := openEncryptedClient(t, dir)
			c.client = &fakeConnection{hasSession: true}
			if err := c.remoteLogout(); err != nil {
				t.Fatal(err)
			}
			if paired {
				c.client = &fakeConnection{hasSession: true}
				c.onConnectionEvent(c.eventEpoch, &events.PairSuccess{})
			}
			c.Close()
			if info, err := backup.Status(dir); err != nil || info != nil {
				t.Errorf("se ofrece la copia de A: %+v %v", info, err)
			}
			base := filepath.Join(dir, "chats.db")
			broken := bytes.Repeat([]byte{0x9E}, 64<<10)
			for _, s := range []string{"-wal", "-shm"} {
				_ = os.Remove(base + s)
			}
			if err := os.WriteFile(base, broken, 0600); err != nil {
				t.Fatal(err)
			}
			if err := backup.RequestRestore(dir); err != nil {
				t.Fatal(err)
			}
			b, err := fixOpen(dir)
			if err == nil {
				defer b.Close()
				if b.RestoreOutcome() == "done" {
					t.Fatal("se restauró la copia de A")
				}
			}
			if raw, err := os.ReadFile(base); err != nil || !bytes.Equal(raw, broken) {
				t.Error("la base de B se movió o cambió")
			}
		})
	}
}

// D8: actualización desde la 1.8.0, sin época, seguida de restauración.
func TestD8ActualizarSinEpocaYRestaurar(t *testing.T) {
	for name, strip := range map[string]string{
		"sin época":        "DELETE FROM app_metadata",
		"sin app_metadata": "DROP TABLE app_metadata",
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			openEncryptedClient(t, dir).Close()
			for _, file := range []string{"cuenta-actual", "data-generation"} {
				_ = os.Remove(filepath.Join(dir, file))
			}
			base := filepath.Join(dir, "chats.db")
			db := fixDB(t, base)
			var ddl string
			if err := db.QueryRow("SELECT sql FROM sqlite_schema WHERE name='app_metadata'").Scan(&ddl); err != nil {
				t.Fatal(err)
			}
			addChats(t, db, 1, 3)
			fixExec(t, db, strip)
			db.Close()
			openEncryptedClient(t, dir).Close()
			if info, err := backup.Status(dir); err != nil || info == nil {
				t.Fatalf("la primera copia no se ofrece: %+v %v", info, err)
			}
			db = fixDB(t, filepath.Join(dir, "copia", "chats.db"))
			var copied string
			err := db.QueryRow("SELECT sql FROM sqlite_schema WHERE name='app_metadata'").Scan(&copied)
			db.Close()
			if err != nil || copied != ddl {
				t.Errorf("app_metadata de la copia: %q %v", copied, err)
			}
			db = fixDB(t, base)
			addChats(t, db, 4, 5)
			db.Close()
			if err := backup.RequestRestore(dir); err != nil {
				t.Fatal(err)
			}
			c := openEncryptedClient(t, dir)
			defer c.Close()
			if got := countChats(t, base); c.RestoreOutcome() != "done" || got != 3 {
				t.Errorf("restore=%q chats=%d", c.RestoreOutcome(), got)
			}
		})
	}
}

// failingCheck deja una base que abre pero no pasa integrity_check.
func failingCheck(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	openEncryptedClient(t, dir).Close()
	db := fixDB(t, filepath.Join(dir, "chats.db"))
	defer db.Close()
	fixExec(t, db, "CREATE TABLE inventada(x CHECK(x>0))")
	fixExec(t, db, "PRAGMA ignore_check_constraints=ON")
	fixExec(t, db, "INSERT INTO inventada VALUES(-1)")
	if err := os.WriteFile(filepath.Join(dir, "data-generation"), []byte("1"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "copia"), 0700); err != nil {
		t.Fatal(err)
	}
	return dir
}

// D9: «Abrir sin copia» abre, anota la generación y no vuelve a fallar.
func TestD9SinCopiaAbreYNoRepite(t *testing.T) {
	dir := failingCheck(t)
	if c, err := fixOpen(dir); !errors.Is(err, backup.ErrBackup) {
		if err == nil {
			c.Close()
		}
		t.Fatalf("sin la marca debe fallar la copia: %v", err)
	}
	skip := filepath.Join(dir, "copia", "sin-copia")
	if err := os.WriteFile(skip, nil, 0600); err != nil {
		t.Fatal(err)
	}
	for start := 1; start <= 2; start++ {
		c, err := fixOpen(dir)
		if err != nil {
			t.Fatalf("arranque %d: %v", start, err)
		}
		c.Close()
		raw, err := os.ReadFile(filepath.Join(dir, "data-generation"))
		if _, serr := os.Lstat(skip); err != nil || string(raw) != "2" || !errors.Is(serr, os.ErrNotExist) {
			t.Errorf("arranque %d: generación %q, sin-copia: %v", start, raw, serr)
		}
	}
}

// D10: aunque falle un paso, el cierre de la persona no deja copias.
func TestD10CierreConUnPasoFallidoNoDejaCopias(t *testing.T) {
	for name, breakStep := range map[string]func(c *Client){
		"historial": func(c *Client) { c.chats.Close() },
		"sesión":    func(c *Client) { c.db.Close() },
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			c := loggedInClient(t, dir)
			paths := makeBackupArtifacts(t, dir)
			breakStep(c)
			if err := c.purgeLocalData(true); err == nil {
				t.Fatal("se calló el paso fallido")
			}
			assertGone(t, paths)
		})
	}
}
