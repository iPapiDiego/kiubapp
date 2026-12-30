package backup_test

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"syscall"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/backup"
)

const childOp, childDir, childStep = "BACKUP_CHILD_OP", "BACKUP_CHILD_DIR", "BACKUP_CHILD_STEP"

// TestProcesoHijo solo actúa en el proceso que lanzan las pruebas de corte.
func TestProcesoHijo(t *testing.T) {
	dir := os.Getenv(childDir)
	if dir == "" {
		t.Skip("solo para el proceso hijo")
	}
	hooks := backup.Hooks{Step: func(s string) error {
		if s == os.Getenv(childStep) {
			_ = syscall.Kill(os.Getpid(), syscall.SIGKILL)
			time.Sleep(10 * time.Second)
		}
		return nil
	}}
	op := backup.Ensure
	if os.Getenv(childOp) == "restore" {
		op = backup.Restore
	}
	_, err := op(context.Background(), dir, master(), hooks)
	must(t, err)
}

// killAt ejecuta op en otro proceso y exige que muera en step.
func killAt(t *testing.T, op, dir, step string) {
	t.Helper()
	cmd := exec.Command(os.Args[0], "-test.run=^TestProcesoHijo$", "-test.timeout=30s")
	cmd.Env = append(os.Environ(), childOp+"="+op, childDir+"="+dir, childStep+"="+step)
	out := &bytes.Buffer{}
	cmd.Stdout, cmd.Stderr = out, out
	err := cmd.Run()
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		status, ok := exit.Sys().(syscall.WaitStatus)
		if ok && status.Signaled() && status.Signal() == syscall.SIGKILL {
			return
		}
	}
	t.Fatalf("el hijo no murió en %s: %v\n%s", step, err, out)
}

func TestProcesoMuertoEnCadaPasoDeEnsure(t *testing.T) {
	for _, step := range ensureSteps {
		t.Run(step, func(t *testing.T) {
			dir, old, current := withOldCopy(t)
			killAt(t, "ensure", dir, step)
			assertEnsureCut(t, dir, step, old, current)
		})
	}
}

func TestProcesoMuertoEnCadaPasoDeRestore(t *testing.T) {
	for _, step := range restoreSteps {
		t.Run(step, func(t *testing.T) {
			dir, old, current := copied(t)
			ask(t, dir)
			killAt(t, "restore", dir, step)
			assertRestoreCut(t, dir, old, current)
		})
	}
}
