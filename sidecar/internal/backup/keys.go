package backup

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/ncruces/go-sqlite3"
	"whatsapp-app/sidecar/internal/securedb"
)

func validateEnsureKey(ctx context.Context, dir string, key securedb.Key) (bool, error) {
	base := basePath(dir)
	err := securedb.Check(ctx, base, key)
	if err == nil {
		return false, nil
	}
	if ctx.Err() != nil {
		return false, ctx.Err()
	}
	oldCopy := copyPath(dir)
	if _, exists, lerr := lstatCopyFile(dir, copyFileName); lerr == nil && exists {
		if cerr := securedb.Check(ctx, oldCopy, key); cerr == nil {
			return true, nil
		} else if ctx.Err() != nil {
			return false, ctx.Err()
		}
	}
	if errors.Is(err, securedb.ErrKey) {
		return false, securedb.ErrKey
	}
	// Base dañada sin copia previa: no se puede distinguir de otra clave.
	return false, securedb.ErrKey
}

func restoreCandidates(dir string) []string {
	paths := []string{copyPath(dir), basePath(dir), restoringPath(dir)}
	if name, err := readPointerFolder(dir); err == nil && fileNameSafe(name) {
		paths = append(paths, filepath.Join(dir, name, copyFileName))
	}
	return paths
}

func restoreCandidateInfo(dir, path string) (os.FileInfo, bool, error) {
	if path == copyPath(dir) {
		return lstatCopyFile(dir, copyFileName)
	}
	if filepath.Dir(path) == copyDir(dir) {
		return lstatCopyFile(dir, filepath.Base(path))
	}
	return lstatRegular(path)
}

func validateRestoreKey(ctx context.Context, dir string, key securedb.Key) error {
	anyExisting := false
	for _, path := range restoreCandidates(dir) {
		info, exists, err := restoreCandidateInfo(dir, path)
		if err != nil || !exists || info.Size() == 0 {
			continue
		}
		anyExisting = true
		err = securedb.Check(ctx, path, key)
		if err == nil {
			return nil
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
	}
	if !anyExisting {
		return nil
	}
	return securedb.ErrKey
}

func transientReadError(err error) bool {
	if err == nil {
		return false
	}
	return errors.Is(err, securedb.ErrBusy) || errors.Is(err, securedb.ErrNoSpace) ||
		errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) ||
		errors.Is(err, sqlite3.BUSY) || errors.Is(err, sqlite3.LOCKED) ||
		errors.Is(err, sqlite3.IOERR_READ) || errors.Is(err, sqlite3.CANTOPEN) ||
		errors.Is(err, syscall.EIO) || errors.Is(err, syscall.EACCES) ||
		errors.Is(err, syscall.EPERM) || errors.Is(err, syscall.EBUSY)
}

func readCurrentEpochFromDB(ctx context.Context, db *sql.DB) (string, bool, error) {
	var check string
	if err := db.QueryRowContext(ctx, "PRAGMA integrity_check").Scan(&check); err != nil {
		if transientReadError(err) {
			return "", false, safeErr("no se pudo leer la base")
		}
		if errors.Is(err, sqlite3.CORRUPT) || errors.Is(err, sqlite3.NOTADB) {
			return "", false, nil
		}
		return "", false, safeErr("no se pudo leer la base")
	}
	if check != "ok" {
		return "", false, nil
	}
	var epoch string
	if err := db.QueryRowContext(ctx, "SELECT value FROM app_metadata WHERE key='account_epoch'").Scan(&epoch); err != nil {
		return "", true, nil
	}
	return strings.TrimSpace(epoch), true, nil
}

// readCurrentEpoch distingue base legible (aunque sin época) de base dañada;
// un error pasajero se devuelve para rechazar sin apartar nada (D4).
func readCurrentEpoch(ctx context.Context, dir string, key securedb.Key) (string, bool, error) {
	base := basePath(dir)
	info, exists, err := lstatRegular(base)
	if err != nil {
		return "", false, safeErr("no se pudo leer la base")
	}
	if !exists || info.Size() == 0 {
		return "", false, nil
	}
	isPlain, err := isPlaintext(base)
	if err != nil {
		return "", false, safeErr("no se pudo leer la base")
	}
	if isPlain {
		return "", false, nil
	}
	f, err := os.OpenFile(base, os.O_RDONLY|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return "", false, safeErr("no se pudo leer la base")
	}
	_ = f.Close()
	hadWAL := pathExists(base + "-wal")
	hadSHM := pathExists(base + "-shm")
	cleanup := func() {
		if !hadWAL {
			_ = removeIfExists(base + "-wal")
		}
		if !hadSHM {
			_ = removeIfExists(base + "-shm")
		}
	}
	defer cleanup()
	db, err := securedb.Open(base, key, securedb.Options{ReadOnly: true, MaxConns: 1})
	if err != nil {
		if ctx.Err() != nil {
			return "", false, ctx.Err()
		}
		if errors.Is(err, securedb.ErrKey) || errors.Is(err, securedb.ErrCorrupt) {
			return "", false, nil
		}
		return "", false, safeErr("no se pudo leer la base")
	}
	defer db.Close()
	epoch, readable, err := readCurrentEpochFromDB(ctx, db)
	if err != nil {
		if ctx.Err() != nil {
			return "", false, ctx.Err()
		}
		return "", false, err
	}
	return epoch, readable, nil
}
