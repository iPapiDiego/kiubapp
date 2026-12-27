package securedb

import (
	"context"
	"errors"
	"os"
	"path/filepath"
)

func restoreOriginal(ctx context.Context, path string, key Key, h Hooks, empty bool) (Result, error) {
	if err := relocateLegacyAux(path, true); err != nil {
		return Fresh, err
	}
	if err := recoverPlain(ctx, path+".plain"); err != nil {
		return Fresh, err
	}
	if err := validateOriginal(ctx, path+".plain"); err != nil {
		return Fresh, err
	}
	if empty {
		if err := ensureNoOriginalAux(path); err != nil {
			return Fresh, err
		}
		info, err := os.Stat(path)
		if err != nil || info.Size() != 0 {
			return Fresh, ErrConflict
		}
		if err = os.Remove(path); err != nil {
			return Fresh, ErrConflict
		}
		if err = syncDirectory(filepath.Dir(path)); err != nil {
			return Fresh, err
		}
	}
	if err := rename(path+".plain", path); err != nil {
		return Fresh, err
	}
	info, err := os.Stat(path)
	if err != nil {
		return Fresh, ErrCorrupt
	}
	return migratePlain(ctx, path, key, h, info)
}

func recoverEncrypted(ctx context.Context, path string, key Key, hasOriginal bool) (Result, error) {
	hotJournal := nonEmpty(path + "-journal")
	if hasOriginal {
		// Verify the key without applying an old plaintext journal to the encrypted file.
		err := validateImmutable(ctx, path, key)
		if errors.Is(err, ErrKey) {
			return Fresh, ErrKey
		}
		if err != nil && !hotJournal {
			return Fresh, err
		}
		if err := ctx.Err(); err != nil {
			return Fresh, err
		}
		if err := relocateLegacyAux(path, false); err != nil {
			return Fresh, err
		}
		if err := recoverPlain(ctx, path+".plain"); err != nil {
			return Fresh, err
		}
		hotJournal = nonEmpty(path + "-journal")
	} else if hotJournal {
		// Never open for writing when the main file identifies a wrong key.
		if err := validateImmutable(ctx, path, key); errors.Is(err, ErrKey) {
			return Fresh, ErrKey
		}
		if err := ctx.Err(); err != nil {
			return Fresh, err
		}
	}
	if hotJournal {
		// Opening read-write lets SQLite roll back the pending encrypted journal.
		db, err := openContext(ctx, path, key, Options{MaxConns: 1})
		if err != nil {
			return Fresh, err
		}
		if err = db.Close(); err != nil {
			return Fresh, classifyError(ctx, err, true)
		}
	}
	db, err := openContext(ctx, path, key, Options{ReadOnly: true, MaxConns: 1})
	if err != nil {
		return Fresh, err
	}
	if hasOriginal {
		err = checkOriginal(ctx, db, path+".plain")
	}
	closeErr := db.Close()
	if err == nil {
		err = closeErr
	}
	if err != nil {
		return Fresh, err
	}
	if err = ctx.Err(); err != nil {
		return Fresh, err
	}
	if hasOriginal {
		if err = clearFiles(path + ".plain"); err != nil {
			return Fresh, err
		}
	}
	if err = clearFiles(path + ".encrypting"); err != nil {
		return Fresh, err
	}
	if !hasOriginal {
		if err = clearAux(path + ".plain"); err != nil {
			return Fresh, err
		}
		return AlreadyEncrypted, nil
	}
	return Migrated, nil
}

func removeEmpty(path string) error {
	info, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return ErrCorrupt
	}
	if info.Size() != 0 {
		return ErrConflict
	}
	if err = os.Remove(path); err != nil {
		return ErrCorrupt
	}
	return nil
}
