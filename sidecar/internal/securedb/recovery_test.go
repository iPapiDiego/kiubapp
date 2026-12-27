package securedb_test

import (
	"bytes"
	"context"
	"errors"
	"os"
	osexec "os/exec"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/securedb"
)

// recover_ arranca de nuevo tras un corte y exige el estado final completo.
func recover_(t *testing.T, base oldBase) {
	t.Helper()
	result, err := migrate(t, base.path, securedb.Hooks{})
	must(t, err)
	if result == securedb.Fresh {
		t.Fatal("tras el corte se trató como instalación nueva")
	}
	assertMigrated(t, base, testKey())
	if again, err := migrate(t, base.path, securedb.Hooks{}); err != nil || again != securedb.AlreadyEncrypted {
		t.Errorf("tercer arranque: %v, %v", again, err)
	}
}

// survives comprueba que tras un corte en step queda una base completa. Hasta
// remove-original incluido, esa base es el original en claro (C7).
func survives(t *testing.T, base oldBase) {
	t.Helper()
	if !plainHas(t, base.path, base.want) && !plainHas(t, base.path+".plain", base.want) {
		t.Fatal("no queda ningún original completo")
	}
}

func TestErrorEnCadaPaso(t *testing.T) {
	for _, step := range stepNames {
		for _, name := range []string{"chats.db", "session.db"} {
			t.Run(step+"/"+name, func(t *testing.T) {
				base := newOld(t, name, 100)
				cut := errors.New("corte")
				_, err := migrate(t, base.path, securedb.Hooks{Step: func(s string) error {
					if s == step {
						return cut
					}
					return nil
				}})
				if err == nil {
					t.Fatal("se ignoró el error del paso")
				}
				survives(t, base)
				recover_(t, base)
			})
		}
	}
}

const childPath, childStep = "SECUREDB_CHILD_PATH", "SECUREDB_CHILD_STEP"

// TestProcesoHijo solo actúa dentro del proceso que lanzan las pruebas de corte.
func TestProcesoHijo(t *testing.T) {
	path := os.Getenv(childPath)
	if path == "" {
		t.Skip("solo para el proceso hijo")
	}
	_, err := securedb.Migrate(context.Background(), path, testKey(), securedb.Hooks{Step: func(s string) error {
		if s == os.Getenv(childStep) {
			_ = syscall.Kill(os.Getpid(), syscall.SIGKILL)
			time.Sleep(10 * time.Second)
		}
		return nil
	}})
	must(t, err)
}

func child(path, step string) (*osexec.Cmd, *bytes.Buffer) {
	cmd := osexec.Command(os.Args[0], "-test.run=^TestProcesoHijo$", "-test.timeout=30s")
	cmd.Env = append(os.Environ(), childPath+"="+path, childStep+"="+step)
	out := &bytes.Buffer{}
	cmd.Stdout, cmd.Stderr = out, out
	return cmd, out
}

func killed(err error) bool {
	var exit *osexec.ExitError
	if !errors.As(err, &exit) {
		return false
	}
	status, ok := exit.Sys().(syscall.WaitStatus)
	return ok && status.Signaled() && status.Signal() == syscall.SIGKILL
}

func TestProcesoMuertoEnCadaPaso(t *testing.T) {
	for _, step := range stepNames {
		t.Run(step, func(t *testing.T) {
			base := newOld(t, "chats.db", 100)
			cmd, out := child(base.path, step)
			if err := cmd.Run(); !killed(err) {
				t.Fatalf("el hijo no murió en %s: %v\n%s", step, err, out)
			}
			survives(t, base)
			recover_(t, base)
		})
	}
}

// El momento exacto varía; el resultado debe ser correcto en cualquiera.
func TestProcesoMuertoAMitadDeLaCopia(t *testing.T) {
	base := newClosed(t, 1)
	db := openPlain(t, base.path)
	exec(t, db, "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<6000) "+
		"INSERT INTO messages SELECT 'a@s','g'||i,i,NULL,CAST('{}'||hex(zeroblob(2000)) AS BLOB) FROM n WHERE 0")
	exec(t, db, "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<6000) "+
		"INSERT INTO extra_sin_rowid SELECT hex(zeroblob(1000)),i,0 FROM n")
	base.want = snapshot(t, db)
	must(t, db.Close())
	cmd, out := child(base.path, "")
	must(t, cmd.Start())
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	deadline := time.After(20 * time.Second)
	for running := true; running; {
		select {
		case err := <-done:
			must(t, err)
			t.Log("el hijo terminó antes del corte:", out.Len())
			running = false
		case <-deadline:
			_ = cmd.Process.Kill()
			t.Fatal("el hijo no avanzó")
		case <-time.After(time.Millisecond):
			if info, err := os.Stat(base.path + ".encrypting"); err == nil && info.Size() > 256<<10 {
				_ = cmd.Process.Kill()
				<-done
				survives(t, base)
				running = false
			}
		}
	}
	recover_(t, base)
}

// prepared deja un original volcado y, aparte, su versión ya cifrada.
func prepared(t *testing.T) (base oldBase, plain, encrypted string) {
	t.Helper()
	base = newClosed(t, 100)
	keep := t.TempDir()
	plain, encrypted = filepath.Join(keep, "plain.db"), filepath.Join(keep, "enc.db")
	copyFile(t, base.path, plain)
	mustMigrate(t, base, securedb.Migrated)
	copyFile(t, base.path, encrypted)
	must(t, os.Remove(base.path))
	return base, plain, encrypted
}

func TestEstadosIntermedios(t *testing.T) {
	garbage := bytes.Repeat([]byte{0x9E}, 6000)
	cases := map[string]func(t *testing.T, path, plain, encrypted string){
		"solo plain": func(t *testing.T, path, plain, _ string) {
			copyFile(t, plain, path+".plain")
		},
		"plain y encrypting a medias": func(t *testing.T, path, plain, _ string) {
			copyFile(t, plain, path+".plain")
			must(t, os.WriteFile(path+".encrypting", garbage, 0600))
		},
		"plain y encrypting completo": func(t *testing.T, path, plain, encrypted string) {
			copyFile(t, plain, path+".plain")
			copyFile(t, encrypted, path+".encrypting")
		},
		"original y encrypting a medias": func(t *testing.T, path, plain, _ string) {
			copyFile(t, plain, path)
			for _, suffix := range []string{"", "-wal", "-journal"} {
				must(t, os.WriteFile(path+".encrypting"+suffix, garbage, 0600))
			}
		},
		"cifrada y plain": func(t *testing.T, path, plain, encrypted string) {
			copyFile(t, encrypted, path)
			copyFile(t, plain, path+".plain")
		},
	}
	for name, arrange := range cases {
		t.Run(name, func(t *testing.T) {
			base, plain, encrypted := prepared(t)
			arrange(t, base.path, plain, encrypted)
			recover_(t, base)
		})
	}
}

// Un original viejo nunca sustituye a una cifrada que ya tiene datos nuevos.
func TestCifradaConDatosNuevosNoSePisa(t *testing.T) {
	base, plain, encrypted := prepared(t)
	copyFile(t, encrypted, base.path)
	db, err := securedb.Open(base.path, testKey(), securedb.Options{MaxConns: 1})
	must(t, err)
	exec(t, db, "INSERT INTO chats VALUES('nuevo@s',x'01')")
	base.want = snapshot(t, db)
	must(t, db.Close())
	copyFile(t, plain, base.path+".plain")
	recover_(t, base)
}

// Si path no sirve, el original conservado no se pierde.
func TestCifradaDañadaNoBorraElOriginal(t *testing.T) {
	base, plain, encrypted := prepared(t)
	copyFile(t, encrypted, base.path)
	damage(t, base.path)
	copyFile(t, plain, base.path+".plain")
	_, err := migrate(t, base.path, securedb.Hooks{})
	if err != nil {
		survives(t, base)
		return
	}
	assertMigrated(t, base, testKey())
}
