package securedb

import (
	"context"
	"errors"
	"os"
	"path/filepath"
)

// Result describes the state discovered or reached by Migrate.
type Result int

const (
	Fresh Result = iota
	AlreadyEncrypted
	Migrated
)

// Hooks permit controlled interruption and free-space measurement.
type Hooks struct {
	Step      func(string) error
	FreeBytes func(string) (uint64, error)
}

// Migrate recovers a legacy database before copying and activating it.
// Callers must stop all writers before migration.
func Migrate(ctx context.Context, path string, key Key, h Hooks) (Result, error) {
	defer clear(key[:])
	if key == (Key{}) {
		return Fresh, ErrKey
	}
	if err := ctx.Err(); err != nil {
		return Fresh, err
	}
	original, err := os.Stat(path + ".plain")
	hasOriginal := err == nil
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return Fresh, errors.New("no se pudo leer el original conservado")
	}
	if hasOriginal && !original.Mode().IsRegular() {
		return Fresh, ErrCorrupt
	}
	info, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		if !hasOriginal {
			return Fresh, nil
		}
		return restoreOriginal(ctx, path, key, h, false)
	}
	if err != nil {
		return Fresh, errors.New("no se pudo leer la base")
	}
	if info.Size() == 0 {
		if hasOriginal {
			return restoreOriginal(ctx, path, key, h, true)
		}
		if !exists(path + "-wal") {
			return Fresh, nil
		}
	}
	isPlain, err := plain(path)
	if err != nil {
		return Fresh, errors.New("no se pudo leer la base")
	}
	if hasOriginal && os.SameFile(info, original) {
		if !isPlain {
			db, e := openContext(ctx, path, key, Options{ReadOnly: true, MaxConns: 1})
			if e != nil {
				return Fresh, e
			}
			if e = db.Close(); e != nil {
				return Fresh, classifyError(ctx, e, true)
			}
		}
		if err = syncPath(path); err != nil {
			return Fresh, err
		}
		if err = os.Remove(path + ".plain"); err != nil {
			return Fresh, errors.New("no se pudo retirar el original duplicado")
		}
		if err = syncDirectory(filepath.Dir(path)); err != nil {
			return Fresh, err
		}
		hasOriginal = false
	}
	if isPlain && hasOriginal {
		return Fresh, ErrConflict
	}
	if isPlain {
		return migratePlain(ctx, path, key, h, info)
	}
	return recoverEncrypted(ctx, path, key, hasOriginal)
}
