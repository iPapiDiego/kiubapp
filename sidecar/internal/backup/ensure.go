package backup

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"time"

	"whatsapp-app/sidecar/internal/securedb"
)

func ensureDecision(dir string) (os.FileInfo, bool, error) {
	copyExists, err := copyDirExists(dir)
	if err != nil {
		return nil, false, ErrBackup
	}
	if copyExists {
		skip, err := skipSelected(dir)
		if err != nil {
			return nil, false, ErrBackup
		}
		if skip {
			return nil, false, nil
		}
	}
	base := basePath(dir)
	info, exists, err := lstatRegular(base)
	if err != nil {
		return nil, false, ErrBackup
	}
	if !exists || info.Size() == 0 {
		writeGenerationBestEffort(dir)
		return nil, false, nil
	}
	isPlain, err := isPlaintext(base)
	if err != nil {
		return nil, false, ErrBackup
	}
	if isPlain {
		return nil, false, nil
	}
	gen, state, err := readGenerationState(dir)
	if err != nil {
		return nil, false, ErrBackup
	}
	if state == generationValid && gen >= Generation {
		return nil, false, nil
	}
	if (state == generationInvalid || state == generationMissing) && validCopyProtected(dir) {
		writeGenerationBestEffort(dir)
		return nil, false, nil
	}
	return info, true, nil
}

func ensure(ctx context.Context, dir string, master securedb.Key, hooks Hooks) (bool, error) {
	if err := ctx.Err(); err != nil {
		return false, err
	}
	if master == (securedb.Key{}) {
		return false, securedb.ErrKey
	}
	if dir == "" {
		return false, ErrBackup
	}
	if pathExists(pointerPath(dir)) {
		return false, nil
	}
	info, needCopy, err := ensureDecision(dir)
	if err != nil {
		return false, err
	}
	if !needCopy {
		return false, nil
	}
	base := basePath(dir)
	key := master.Derive("chats.db")
	defer clear(key[:])
	keyViaCopy, err := validateEnsureKey(ctx, dir, key)
	if err != nil {
		return false, mapEnsureError(ctx, err, keyViaCopy)
	}
	if err := ctx.Err(); err != nil {
		return false, err
	}
	if err := recoverEnsureArtifacts(dir); err != nil {
		return false, ErrBackup
	}
	if err := removeIfExists(pendingPath(dir)); err != nil {
		return false, ErrBackup
	}
	need := uint64(info.Size())
	if walInfo, werr := os.Lstat(base + "-wal"); werr == nil && walInfo.Mode().IsRegular() && walInfo.Mode()&os.ModeSymlink == 0 && walInfo.Size() > 0 {
		need += uint64(walInfo.Size())
	}
	free := hooks.FreeBytes
	if free == nil {
		free = securedb.AvailableBytes
	}
	available, err := free(dir)
	if err != nil {
		return false, mapFreeError(ctx, err)
	}
	if err := ctx.Err(); err != nil {
		return false, err
	}
	if available < need {
		return false, securedb.ErrNoSpace
	}
	return copyAndActivate(ctx, dir, key, base, hooks, keyViaCopy)
}

func copyAndActivate(ctx context.Context, dir string, key securedb.Key, base string, hooks Hooks, keyViaCopy bool) (bool, error) {
	src, err := securedb.Open(base, key, securedb.Options{MaxConns: 1})
	if err != nil {
		return false, mapEnsureError(ctx, err, keyViaCopy)
	}
	if err := integrityCheck(ctx, src); err != nil {
		_ = src.Close()
		if ctx.Err() != nil {
			return false, ctx.Err()
		}
		return false, ErrBackup
	}
	epoch, err := ensureSourceEpoch(ctx, src)
	if err != nil {
		_ = src.Close()
		return false, mapEnsureError(ctx, err, keyViaCopy)
	}
	counts, fk, err := measureDB(ctx, src)
	if err != nil {
		_ = src.Close()
		if ctx.Err() != nil {
			return false, ctx.Err()
		}
		return false, ErrBackup
	}
	if err := stepHook(ctx, hooks, "copy"); err != nil {
		_ = src.Close()
		return false, mapStepError(ctx, err)
	}
	if err := ensurePrivateDir(copyDir(dir), 0700); err != nil {
		_ = src.Close()
		return false, ErrBackup
	}
	pending := pendingPath(dir)
	if err := copySQLite(ctx, src, pending, key); err != nil {
		_ = src.Close()
		_ = clearPendingCopy(dir)
		return false, mapEnsureError(ctx, err, false)
	}
	if err := src.Close(); err != nil {
		_ = clearPendingCopy(dir)
		return false, ErrBackup
	}
	if err := verifyPending(ctx, dir, pending, key, counts, fk, hooks); err != nil {
		return false, err
	}
	if err := stepHook(ctx, hooks, "activate"); err != nil {
		_ = clearPendingCopy(dir)
		return false, mapStepError(ctx, err)
	}
	pendingInfo, _, err := lstatRegular(pending)
	if err != nil || pendingInfo == nil {
		_ = clearPendingCopy(dir)
		return false, ErrBackup
	}
	infoValue := Info{CreatedAt: time.Now().Unix(), Generation: Generation, Bytes: pendingInfo.Size(), Account: epoch}
	if err := activateCopy(dir, pending, infoValue); err != nil {
		_ = clearPendingCopy(dir)
		_ = recoverEnsureArtifacts(dir)
		return false, ErrBackup
	}
	if err := stepHook(ctx, hooks, "generation"); err != nil {
		return false, mapStepError(ctx, err)
	}
	writeGenerationBestEffort(dir)
	return true, nil
}

func verifyPending(ctx context.Context, dir, pending string, key securedb.Key, counts map[string]int64, fk int64, hooks Hooks) error {
	if err := stepHook(ctx, hooks, "verify"); err != nil {
		_ = clearPendingCopy(dir)
		return mapStepError(ctx, err)
	}
	if err := verifyEncrypted(ctx, pending, key, counts, fk); err != nil {
		_ = clearPendingCopy(dir)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if errors.Is(err, securedb.ErrNoSpace) {
			return securedb.ErrNoSpace
		}
		return ErrBackup
	}
	if err := stepHook(ctx, hooks, "sync"); err != nil {
		_ = clearPendingCopy(dir)
		return mapStepError(ctx, err)
	}
	if err := syncEntry(pending); err != nil {
		_ = clearPendingCopy(dir)
		return ErrBackup
	}
	if err := syncDir(copyDir(dir)); err != nil {
		_ = clearPendingCopy(dir)
		return ErrBackup
	}
	return nil
}

func clearPendingCopy(dir string) error {
	pending := pendingPath(dir)
	if err := removeIfExists(pending); err != nil {
		return err
	}
	return clearAux(pending)
}

func recoverEnsureArtifacts(dir string) error {
	copia := copyDir(dir)
	_, exists, err := lstatDir(copia)
	if err != nil {
		return err
	}
	if !exists {
		return nil
	}
	dest := copyPath(dir)
	backup := copyBackupPath(dir)
	if pathExists(backup) {
		if pathExists(dest) {
			if err := removePathTree(backup); err != nil {
				return err
			}
		} else {
			if err := renameNoReplace(backup, dest); err != nil {
				return err
			}
		}
	}
	for _, name := range []string{".info.json.nuevo"} {
		if err := removeIfExists(filepath.Join(copia, name)); err != nil {
			return err
		}
	}
	return nil
}

func replaceWithBackup(staged, dest, backup string) (bool, error) {
	_, exists, err := lstatRegular(dest)
	if err != nil {
		return false, err
	}
	if !exists {
		if pathExists(dest) {
			return false, safeErr("el destino ya existe")
		}
		if err := renameNoReplace(staged, dest); err != nil {
			return false, err
		}
		return false, nil
	}
	if pathExists(backup) {
		if err := removePathTree(backup); err != nil {
			return false, err
		}
	}
	if err := renameNoReplace(dest, backup); err != nil {
		return false, err
	}
	if err := renameNoReplace(staged, dest); err != nil {
		_ = renameNoReplace(backup, dest)
		return false, err
	}
	return true, nil
}

func activateCopy(dir, pending string, info Info) error {
	data, err := json.Marshal(info)
	if err != nil {
		return safeErr("no se pudo describir la copia")
	}
	dest := copyPath(dir)
	backup := copyBackupPath(dir)
	hadOld, err := replaceWithBackup(pending, dest, backup)
	if err != nil {
		return err
	}
	if err := safeReplaceFile(infoPath(dir), data); err != nil {
		if hadOld {
			_ = os.Remove(dest)
			_ = renameNoReplace(backup, dest)
		} else {
			_ = os.Remove(dest)
		}
		return err
	}
	if hadOld {
		if err := removeIfExists(backup); err != nil {
			return err
		}
	}
	return syncDir(copyDir(dir))
}
