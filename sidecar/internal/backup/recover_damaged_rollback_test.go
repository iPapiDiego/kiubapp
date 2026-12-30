package backup_test

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"whatsapp-app/sidecar/internal/backup"
)

// Un corte antes de activar conserva la base original, incluso si ya estaba dañada.
func TestRecoverDevuelveBaseDanadaSinBloquear(t *testing.T) {
	dir, _, _ := copied(t)
	ask(t, dir)
	folder := writePointerTo(t, dir)
	damage(t, basePath(dir))
	original, err := os.ReadFile(basePath(dir))
	must(t, err)
	must(t, os.Rename(basePath(dir), filepath.Join(folder, "chats.db")))
	temp := basePath(dir) + ".restaurando"
	must(t, os.WriteFile(temp, []byte("temporal dañado"), 0600))

	done, err := restore(t, dir, backup.Hooks{})
	if done || err != nil {
		t.Fatalf("restaurada=%v error=%v", done, err)
	}
	got, err := os.ReadFile(basePath(dir))
	must(t, err)
	if !bytes.Equal(got, original) {
		t.Fatal("la base devuelta no conserva los bytes originales")
	}
	for _, path := range []string{temp, pointerPath(dir), requestPath(dir)} {
		if exists(path) {
			t.Errorf("quedó %s", filepath.Base(path))
		}
	}
}

// Sin base en el origen ni en la apartada, no se crea una base vacía.
func TestRecoverSinBaseApartadaMantieneApunte(t *testing.T) {
	dir, _, _ := copied(t)
	ask(t, dir)
	writePointerTo(t, dir)
	must(t, os.Remove(basePath(dir)))
	temp := basePath(dir) + ".restaurando"
	must(t, os.WriteFile(temp, []byte("temporal dañado"), 0600))

	done, err := restore(t, dir, backup.Hooks{})
	if done || !errors.Is(err, backup.ErrBackup) {
		t.Fatalf("restaurada=%v error=%v", done, err)
	}
	if exists(basePath(dir)) || !exists(pointerPath(dir)) || !exists(requestPath(dir)) || !exists(temp) {
		t.Fatal("se creó una base o se borró el estado de recuperación")
	}
}

// Una base vacía también puede ser la base dañada que se apartó.
func TestRecoverDevuelveBaseApartadaVacia(t *testing.T) {
	dir, _, _ := copied(t)
	ask(t, dir)
	folder := writePointerTo(t, dir)
	must(t, os.Remove(basePath(dir)))
	must(t, os.WriteFile(filepath.Join(folder, "chats.db"), nil, 0600))

	done, err := restore(t, dir, backup.Hooks{})
	if done || err != nil {
		t.Fatalf("restaurada=%v error=%v", done, err)
	}
	info, err := os.Lstat(basePath(dir))
	must(t, err)
	if info.Size() != 0 || exists(pointerPath(dir)) || exists(requestPath(dir)) {
		t.Fatal("no se devolvió la base vacía o quedó el apunte")
	}
}
