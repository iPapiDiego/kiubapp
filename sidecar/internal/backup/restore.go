package backup

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"strings"

	"whatsapp-app/sidecar/internal/securedb"
)

func restore(ctx context.Context, dir string, master securedb.Key, hooks Hooks) (bool, error) {
	if err := ctx.Err(); err != nil {
		return false, err
	}
	if master == (securedb.Key{}) {
		return false, securedb.ErrKey
	}
	if dir == "" {
		return false, ErrBackup
	}
	copyExists, err := copyDirExists(dir)
	if err != nil {
		return false, ErrBackup
	}
	if !copyExists {
		return false, nil
	}
	pointer := pathExists(pointerPath(dir))
	request := pathExists(requestPath(dir))
	if !pointer && !request {
		return false, nil
	}
	key := master.Derive("chats.db")
	defer clear(key[:])
	if !pointer {
		info, exists, lerr := lstatRegular(copyPath(dir))
		if lerr != nil || !exists || info.Size() == 0 {
			return false, rejectRestore(dir, ErrBackup)
		}
	}
	if verr := validateRestoreKey(ctx, dir, key); verr != nil {
		mapped := mapRestoreKeyError(ctx, verr)
		if errors.Is(mapped, securedb.ErrKey) && !pointer {
			_ = removeIfExists(requestPath(dir))
		}
		return false, mapped
	}
	if pointer {
		return recoverRestorePointer(ctx, dir, key)
	}
	return restoreRequested(ctx, dir, key, hooks)
}

func mapRestoreKeyError(ctx context.Context, err error) error {
	if ctx != nil && ctx.Err() != nil {
		return ctx.Err()
	}
	if errors.Is(err, securedb.ErrKey) {
		return securedb.ErrKey
	}
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return err
	}
	return ErrBackup
}

func clearRestoreTemp(dir string) error {
	temp := restoringPath(dir)
	if err := removeIfExists(temp); err != nil {
		return err
	}
	return clearAux(temp)
}

func rejectRestore(dir string, want error) error {
	_ = removeIfExists(requestPath(dir))
	_ = clearRestoreTemp(dir)
	_ = removeIfExists(pointerTempPath(dir))
	return want
}

func restoreRequested(ctx context.Context, dir string, key securedb.Key, hooks Hooks) (bool, error) {
	if err := clearRestoreTemp(dir); err != nil {
		return false, rejectRestore(dir, ErrBackup)
	}
	if err := stepHook(ctx, hooks, "check"); err != nil {
		return false, rejectRestore(dir, mapStepError(ctx, err))
	}
	copyDB, counts, fk, copyEpoch, copySize, err := inspectRestoreCopy(ctx, dir, key)
	if err != nil {
		return false, rejectRestore(dir, err)
	}
	if err := checkRestoreAccount(ctx, dir, key, copyEpoch); err != nil {
		_ = copyDB.Close()
		return false, rejectRestore(dir, err)
	}
	if err := checkRestoreSpace(ctx, dir, hooks, copySize); err != nil {
		_ = copyDB.Close()
		return false, rejectRestore(dir, err)
	}
	if err := stageRestoreTemp(ctx, dir, key, hooks, copyDB, counts, fk, copyEpoch); err != nil {
		return false, rejectRestore(dir, err)
	}
	if err := stepHook(ctx, hooks, "set-aside"); err != nil {
		return false, rejectRestore(dir, mapStepError(ctx, err))
	}
	if err := setAsideForRestore(ctx, dir); err != nil {
		if errors.Is(err, errKeepPending) {
			return false, ErrBackup
		}
		return false, rejectRestore(dir, ErrBackup)
	}
	if err := stepHook(ctx, hooks, "activate"); err != nil {
		return false, mapStepError(ctx, err)
	}
	if err := activateRestored(ctx, dir); err != nil {
		if ctx.Err() != nil {
			return false, ctx.Err()
		}
		return false, ErrBackup
	}
	if err := stepHook(ctx, hooks, "clear-request"); err != nil {
		return false, mapStepError(ctx, err)
	}
	if err := clearRestoreRequest(dir); err != nil {
		return false, ErrBackup
	}
	return true, nil
}

func inspectRestoreCopy(ctx context.Context, dir string, key securedb.Key) (*sql.DB, map[string]int64, int64, string, int64, error) {
	copyInfo, exists, err := lstatCopyFile(dir, copyFileName)
	if err != nil || !exists || copyInfo.Size() == 0 {
		return nil, nil, 0, "", 0, ErrBackup
	}
	copyDB, err := securedb.Open(copyPath(dir), key, securedb.Options{ReadOnly: true, MaxConns: 1})
	if err != nil {
		return nil, nil, 0, "", 0, mapCopyError(ctx, err)
	}
	counts, fk, copyEpoch, err := inspectDB(ctx, copyDB)
	if err != nil {
		_ = copyDB.Close()
		if ctx.Err() != nil {
			return nil, nil, 0, "", 0, ctx.Err()
		}
		return nil, nil, 0, "", 0, ErrBackup
	}
	if copyEpoch == "" {
		_ = copyDB.Close()
		return nil, nil, 0, "", 0, ErrOtherAccount
	}
	return copyDB, counts, fk, copyEpoch, copyInfo.Size(), nil
}

func checkRestoreAccount(ctx context.Context, dir string, key securedb.Key, copyEpoch string) error {
	currentEpoch, readable, err := readCurrentEpoch(ctx, dir, key)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return ErrBackup
	}
	if readable {
		if currentEpoch == "" || currentEpoch != copyEpoch {
			return ErrOtherAccount
		}
		return nil
	}
	account, err := readAccount(dir)
	if err != nil || account == "" || account != copyEpoch {
		return ErrOtherAccount
	}
	return nil
}

func checkRestoreSpace(ctx context.Context, dir string, hooks Hooks, copySize int64) error {
	free := hooks.FreeBytes
	if free == nil {
		free = securedb.AvailableBytes
	}
	available, err := free(dir)
	if err != nil {
		return mapFreeError(ctx, err)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if available < uint64(copySize) {
		return securedb.ErrNoSpace
	}
	return nil
}

func stageRestoreTemp(ctx context.Context, dir string, key securedb.Key, hooks Hooks, copyDB *sql.DB, counts map[string]int64, fk int64, copyEpoch string) error {
	if err := stepHook(ctx, hooks, "copy"); err != nil {
		_ = copyDB.Close()
		return mapStepError(ctx, err)
	}
	temp := restoringPath(dir)
	if err := copySQLite(ctx, copyDB, temp, key); err != nil {
		_ = copyDB.Close()
		_ = clearRestoreTemp(dir)
		return mapCopyError(ctx, err)
	}
	if err := copyDB.Close(); err != nil {
		_ = clearRestoreTemp(dir)
		return ErrBackup
	}
	if err := stepHook(ctx, hooks, "verify"); err != nil {
		return mapStepError(ctx, err)
	}
	if err := verifyRestoreTemp(ctx, temp, key, counts, fk, copyEpoch); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return ErrBackup
	}
	return nil
}

func verifyRestoreTemp(ctx context.Context, path string, key securedb.Key, want map[string]int64, fk int64, wantEpoch string) error {
	info, exists, err := lstatRegular(path)
	if err != nil || !exists || info.Size() == 0 {
		return safeErr("la copia restaurada no existe")
	}
	db, err := securedb.Open(path, key, securedb.Options{ReadOnly: true, MaxConns: 1})
	if err != nil {
		return mapCopyError(ctx, err)
	}
	defer db.Close()
	if err := integrityCheck(ctx, db); err != nil {
		return err
	}
	got, gotFK, err := measureDB(ctx, db)
	if err != nil {
		return mapCopyError(ctx, err)
	}
	if gotFK != fk || !sameCounts(got, want) {
		return safeErr("la copia restaurada no coincide")
	}
	epoch, ok := readDBEpoch(ctx, db)
	if !ok || strings.TrimSpace(epoch) != wantEpoch {
		return safeErr("la copia restaurada no coincide")
	}
	return nil
}

func readDBEpoch(ctx context.Context, db *sql.DB) (string, bool) {
	var epoch string
	if err := db.QueryRowContext(ctx, "SELECT value FROM app_metadata WHERE key='account_epoch'").Scan(&epoch); err != nil {
		return "", false
	}
	return epoch, true
}

func activateRestored(ctx context.Context, dir string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	return renameNoReplace(restoringPath(dir), basePath(dir))
}

func clearRestoreRequest(dir string) error {
	if err := removeIfExists(requestPath(dir)); err != nil {
		return err
	}
	if err := removeIfExists(pointerPath(dir)); err != nil {
		return err
	}
	if err := removeIfExists(pointerTempPath(dir)); err != nil {
		return err
	}
	if err := syncDir(copyDir(dir)); err != nil {
		return err
	}
	return syncDir(dir)
}

func requestRestore(dir string) error {
	if dir == "" {
		return safeErr("no se pudo pedir la restauración")
	}
	if err := ensurePrivateDir(copyDir(dir), 0700); err != nil {
		return safeErr("no se pudo pedir la restauración")
	}
	info, err := os.Lstat(requestPath(dir))
	if err == nil {
		if !info.Mode().IsRegular() || info.Mode()&os.ModeSymlink != 0 {
			return safeErr("no se pudo pedir la restauración")
		}
		return nil
	}
	if !errors.Is(err, os.ErrNotExist) {
		return safeErr("no se pudo pedir la restauración")
	}
	if err := writeFileExclusive(requestPath(dir), nil); err != nil {
		if pathExists(requestPath(dir)) {
			return nil
		}
		return safeErr("no se pudo pedir la restauración")
	}
	return nil
}
