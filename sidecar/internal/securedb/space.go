package securedb

import (
	"context"
	"errors"
	"os"
	"syscall"
)

// AvailableBytes mide el espacio libre del sistema de archivos. Es una variable
// para que las pruebas puedan simular un disco lleno.
var AvailableBytes = func(dir string) (uint64, error) {
	var s syscall.Statfs_t
	if syscall.Statfs(dir, &s) != nil {
		return 0, errors.New("no se pudo medir el espacio")
	}
	return s.Bavail * uint64(s.Bsize), nil
}

// copySource returns the plaintext original from which Migrate would copy.
func copySource(path string) (string, os.FileInfo, bool) {
	info, err := os.Stat(path)
	if err == nil {
		if !info.Mode().IsRegular() || info.Size() == 0 {
			return "", nil, false
		}
		isPlain, readErr := plain(path)
		if readErr != nil || !isPlain {
			return "", nil, false
		}
		return path, info, true
	}
	if !errors.Is(err, os.ErrNotExist) {
		return "", nil, false
	}
	original, err := os.Stat(path + ".plain")
	if err != nil || !original.Mode().IsRegular() || original.Size() == 0 {
		return "", nil, false
	}
	isPlain, readErr := plain(path + ".plain")
	if readErr != nil || !isPlain {
		return "", nil, false
	}
	return path + ".plain", original, true
}

// PendingCopyBytes devuelve el espacio temporal que Migrate necesita para
// copiar la base si todavía está en claro, o 0 si no hay copia pendiente.
func PendingCopyBytes(path string) uint64 {
	source, info, ok := copySource(path)
	if !ok {
		return 0
	}
	return copyBytes(source, info)
}

// discardStaleEncrypting removes an unfinished copy only when the complete
// plaintext original it would be copied from is still present.
func discardStaleEncrypting(ctx context.Context, path string) error {
	if !exists(path + ".encrypting") {
		return nil
	}
	source, _, ok := copySource(path)
	if !ok {
		return nil
	}
	if err := validateOriginal(ctx, source); err != nil {
		if e := ctx.Err(); e != nil {
			return e
		}
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return err
		}
		// A hot journal or WAL makes read-only validation fail. Leave the
		// leftover untouched: migratePlain recovers the original and clears it.
		return nil
	}
	return clearFiles(path + ".encrypting")
}

func copyBytes(path string, info os.FileInfo) uint64 {
	size := uint64(info.Size())
	if wal, err := os.Stat(path + "-wal"); err == nil && wal.Size() > 0 {
		size += uint64(wal.Size())
	}
	return size
}

// CheckSpace comprueba el espacio libre para todas las copias pendientes de
// paths antes de migrar la primera base.
func CheckSpace(ctx context.Context, dir string, paths []string, h Hooks) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	var total uint64
	for _, path := range paths {
		if err := discardStaleEncrypting(ctx, path); err != nil {
			return err
		}
		total += PendingCopyBytes(path)
	}
	if total == 0 {
		return nil
	}
	free := h.FreeBytes
	if free == nil {
		free = AvailableBytes
	}
	n, err := free(dir)
	if err != nil {
		return classifyError(ctx, err, false)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if n < total {
		return ErrNoSpace
	}
	return nil
}
