package backup_test

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/backup"
)

const cleanupDirEnv = "KIUB_TEST_CLEANUP_DIR"
const cleanupPointEnv = "KIUB_TEST_CLEANUP_POINT"

// El hijo muere dentro de la sonda antes de borrar petición o apunte.
func TestRecoverCorteDuranteLimpieza(t *testing.T) {
	if dir := os.Getenv(cleanupDirEnv); dir != "" {
		target := os.Getenv(cleanupPointEnv)
		backup.SetProbe(func(op, path string) error {
			if op == "antes-borrar" && filepath.Base(path) == target {
				_ = syscall.Kill(os.Getpid(), syscall.SIGKILL)
				time.Sleep(3 * time.Second)
			}
			return nil
		})
		_, _ = backup.Restore(context.Background(), dir, master(), backup.Hooks{})
		return
	}
	for _, point := range []string{"restaurar", "restaurando.json"} {
		for _, empty := range []bool{false, true} {
			for _, missingFolder := range []bool{false, true} {
				name := point
				if empty {
					name += "/base-vacia"
				} else {
					name += "/base-danada"
				}
				if missingFolder {
					name += "/sin-carpeta"
				} else {
					name += "/carpeta-vacia"
				}
				t.Run(name, func(t *testing.T) {
					dir, _, _ := copied(t)
					ask(t, dir)
					folder := writePointerTo(t, dir)
					if empty {
						must(t, os.WriteFile(basePath(dir), nil, 0600))
					} else {
						damage(t, basePath(dir))
					}
					original, err := os.ReadFile(basePath(dir))
					must(t, err)
					must(t, os.Rename(basePath(dir), filepath.Join(folder, "chats.db")))
					must(t, os.WriteFile(basePath(dir)+".restaurando", []byte("temporal dañado"), 0600))
					cmd := exec.Command(os.Args[0], "-test.run=^TestRecoverCorteDuranteLimpieza$")
					cmd.Env = append(os.Environ(), cleanupDirEnv+"="+dir, cleanupPointEnv+"="+point)
					err = cmd.Run()
					var exit *exec.ExitError
					if !errors.As(err, &exit) {
						t.Fatalf("el hijo no murió en el punto pedido: %v", err)
					}
					status, ok := exit.Sys().(syscall.WaitStatus)
					if !ok || !status.Signaled() || status.Signal() != syscall.SIGKILL {
						t.Fatalf("el hijo no recibió SIGKILL: %v", err)
					}
					if !exists(pointerPath(dir)) || !exists(basePath(dir)) {
						t.Fatal("no quedó el estado interrumpido")
					}
					if missingFolder {
						must(t, os.Remove(folder))
					}
					done, err := restore(t, dir, backup.Hooks{})
					if done || err != nil {
						t.Fatalf("restaurada=%v error=%v", done, err)
					}
					got, err := os.ReadFile(basePath(dir))
					must(t, err)
					if !bytes.Equal(got, original) {
						t.Fatal("cambió la base devuelta")
					}
					for _, path := range []string{pointerPath(dir), requestPath(dir), basePath(dir) + ".restaurando"} {
						if exists(path) {
							t.Errorf("quedó %s", filepath.Base(path))
						}
					}
				})
			}
		}
	}
}
