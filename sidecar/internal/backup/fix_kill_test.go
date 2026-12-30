package backup_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/backup"
	"whatsapp-app/sidecar/internal/securedb"
)

const fixDir, fixAt, fixOp = "BACKUP_FIX_DIR", "BACKUP_FIX_AT", "BACKUP_FIX_OP"

// startup imita restoreAtStartup seguido de Ensure.
func startup(dir string) error {
	pending := exists(requestPath(dir)) || exists(pointerPath(dir))
	_, err := backup.Restore(context.Background(), dir, master(), backup.Hooks{})
	if err != nil && (errors.Is(err, securedb.ErrKey) || exists(pointerPath(dir)) || !pending) {
		return err
	}
	if !exists(basePath(dir)) {
		return errors.New("el arranque seguiría sin chats.db y crearía una vacía")
	}
	_, err = backup.Ensure(context.Background(), dir, master(), backup.Hooks{})
	return err
}

// TestFixProcesoHijo muere con SIGKILL en el punto pedido.
func TestFixProcesoHijo(t *testing.T) {
	dir := os.Getenv(fixDir)
	if dir == "" {
		t.Skip("solo para el proceso hijo")
	}
	at, _ := strconv.Atoi(os.Getenv(fixAt))
	n := 0
	backup.SetProbe(func(string, string) error {
		if n++; n == at {
			_ = syscall.Kill(os.Getpid(), syscall.SIGKILL)
			time.Sleep(10 * time.Second)
		}
		return nil
	})
	if os.Getenv(fixOp) == "mark" {
		_ = backup.MarkAccount(dir, epochB)
		return
	}
	_ = startup(dir)
}

// killChild indica si el hijo llegó al punto y murió allí.
func killChild(t testing.TB, op, dir string, at int) bool {
	t.Helper()
	cmd := exec.Command(os.Args[0], "-test.run=^TestFixProcesoHijo$", "-test.timeout=30s")
	cmd.Env = append(os.Environ(), fixDir+"="+dir, fixAt+"="+strconv.Itoa(at), fixOp+"="+op)
	out := &bytes.Buffer{}
	cmd.Stdout, cmd.Stderr = out, out
	err := cmd.Run()
	if err == nil {
		return false
	}
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		if status, ok := exit.Sys().(syscall.WaitStatus); ok && status.Signaled() {
			return true
		}
	}
	t.Fatalf("el hijo falló sin morir en el punto %d: %v\n%s", at, err, out)
	return false
}

// trace devuelve "op nombre" de cada punto que recorre f.
func trace(f func()) []string {
	var points []string
	backup.SetProbe(func(op, path string) error {
		points = append(points, op+" "+filepath.Base(path))
		return nil
	})
	defer backup.SetProbe(nil)
	f()
	return points
}

func prepRestore(t testing.TB, wal bool) (dir, old, current string) {
	t.Helper()
	dir, old, current = copied(t)
	mark(t, dir, epochA)
	if wal {
		leaveWAL(t, dir, "zz-wal")
		current = ids(t, basePath(dir))
	}
	ask(t, dir)
	return dir, old, current
}

// assertRecovered exige que el arranque se recupere sin perder nada.
func assertRecovered(t testing.TB, dir, old, current string) {
	t.Helper()
	err := startup(dir)
	if err == nil {
		err = startup(dir)
	}
	if err != nil {
		t.Errorf("la app no se recupera: %v", err)
		return
	}
	got := ids(t, basePath(dir))
	kept := got == current
	for _, path := range setAside(t, dir) {
		kept = kept || exists(path) && ids(t, path) == current
	}
	if (got != old && got != current) || !kept || ids(t, copyPath(dir)) != old {
		t.Errorf("base %q: se perdió la anterior (%q) o la copia", got, current)
	}
}

func restorePoints(t *testing.T, wal bool) []string {
	t.Helper()
	dir, _, _ := prepRestore(t, wal)
	points := trace(func() { must(t, startup(dir)) })
	if len(points) < 15 {
		t.Fatalf("el punto de inyección ya no cubre Restore: %v", points)
	}
	return points
}

// D1, D2: SIGKILL en cada operación de disco de Restore.
func TestD2SIGKILLEnCadaPuntoDeRestore(t *testing.T) {
	for _, wal := range []bool{false, true} {
		for i, point := range restorePoints(t, wal) {
			t.Run(fmt.Sprintf("wal=%v/%02d %s", wal, i+1, stamp(point)), func(t *testing.T) {
				t.Parallel()
				dir, old, current := prepRestore(t, wal)
				if killChild(t, "restore", dir, i+1) {
					assertRecovered(t, dir, old, current)
				}
			})
		}
	}
}

// Segundo SIGKILL durante la recuperación del primero. Es lenta: sin -short.
func TestD2SIGKILLDuranteLaRecuperacion(t *testing.T) {
	if testing.Short() {
		t.Skip("barrido largo")
	}
	for _, wal := range []bool{false, true} {
		for i, point := range restorePoints(t, wal) {
			t.Run(fmt.Sprintf("wal=%v/%02d %s", wal, i+1, stamp(point)), func(t *testing.T) {
				t.Parallel()
				for second := 1; second < 80; second++ {
					dir, old, current := prepRestore(t, wal)
					killChild(t, "restore", dir, i+1)
					if !killChild(t, "restore", dir, second) {
						return
					}
					assertRecovered(t, dir, old, current)
					if t.Failed() {
						t.Fatalf("segundo corte en el punto %d", second)
					}
				}
			})
		}
	}
}

// stamp quita la marca de tiempo del nombre para que la prueba sea estable.
func stamp(point string) string {
	if i := strings.Index(point, "antes-de-restaurar-"); i >= 0 {
		return point[:i] + "antes-de-restaurar"
	}
	return point
}

// D2: en particular, cortes mientras se escribe el apunte.
func TestD2CorteAntesDeActivarElApunte(t *testing.T) {
	found := 0
	for i, point := range restorePoints(t, false) {
		if !strings.Contains(point, "restaurando.json") || strings.Contains(point, "borrar") {
			continue
		}
		found++
		t.Run(point, func(t *testing.T) {
			dir, old, current := prepRestore(t, false)
			if killChild(t, "restore", dir, i+1) {
				assertRecovered(t, dir, old, current)
			}
		})
	}
	if found == 0 {
		t.Fatal("no se vio ninguna operación sobre el apunte")
	}
}

// D5: sustituir cuenta-actual nunca deja un instante sin archivo.
func TestD5CorteAlSustituirCuentaActual(t *testing.T) {
	probeDir := newDir(t)
	mark(t, probeDir, epochA)
	points := trace(func() { mark(t, probeDir, epochB) })
	if len(points) == 0 {
		t.Fatal("sin puntos al sustituir cuenta-actual")
	}
	for i, point := range points {
		t.Run(fmt.Sprintf("%02d %s", i+1, point), func(t *testing.T) {
			dir := newDir(t)
			mark(t, dir, epochA)
			if !killChild(t, "mark", dir, i+1) {
				return
			}
			raw, err := os.ReadFile(accountPath(dir))
			if err != nil || (string(raw) != epochA && string(raw) != epochB) {
				t.Errorf("cuenta-actual tras el corte: %q %v", raw, err)
			}
		})
	}
}
