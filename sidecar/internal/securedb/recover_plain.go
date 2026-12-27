package securedb

import (
	"context"
	"errors"
	"fmt"
	"os"
)

// recoverPlain lets SQLite roll back or checkpoint before any copy or rename.
func recoverPlain(ctx context.Context, path string) error {
	if info, err := os.Stat(path + "-journal"); err == nil && info.Size() > 0 {
		valid, e := isPlainAux(path+"-journal", "-journal")
		if e != nil || !valid {
			return ErrCorrupt
		}
	} else if err != nil && !errors.Is(err, os.ErrNotExist) {
		return ErrCorrupt
	}
	if err := secureAuxPermissions(path); err != nil {
		return ErrCorrupt
	}
	created := false
	shm, err := os.OpenFile(path+"-shm", os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
	if err == nil {
		created = true
		_ = shm.Close()
	} else if !errors.Is(err, os.ErrExist) {
		return ErrCorrupt
	}
	defer func() {
		if created && !exists(path+"-wal") {
			_ = os.Remove(path + "-shm")
		}
	}()
	db, err := openPlain(path, false)
	if err != nil {
		return err
	}
	var count int
	err = db.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_schema").Scan(&count)
	if err == nil {
		err = integrity(ctx, db)
	}
	if err == nil {
		if info, e := os.Stat(path + "-journal"); e == nil && info.Size() > 0 {
			var version int
			err = db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version)
			if err == nil {
				_, err = db.ExecContext(ctx, "BEGIN EXCLUSIVE")
			}
			if err == nil {
				_, err = db.ExecContext(ctx, fmt.Sprintf("PRAGMA user_version=%d", version))
			}
			if err == nil {
				_, err = db.ExecContext(ctx, "COMMIT")
			} else {
				_, _ = db.ExecContext(context.Background(), "ROLLBACK")
			}
		}
	}
	if err == nil {
		var busy, log, done int
		err = db.QueryRowContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)").Scan(&busy, &log, &done)
		if err == nil && busy != 0 {
			err = ErrBusy
		}
	}
	if err == nil {
		var mode string
		err = db.QueryRowContext(ctx, "PRAGMA journal_mode=DELETE").Scan(&mode)
		if err == nil && mode != "delete" {
			err = ErrBusy
		}
	}
	if closeErr := db.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		e := classifyError(ctx, err, false)
		if errors.Is(e, ErrBusy) || errors.Is(e, context.Canceled) || errors.Is(e, context.DeadlineExceeded) {
			return e
		}
		return ErrCorrupt
	}
	return ensureNoOriginalAux(path)
}

// SQLite must have resolved content-bearing journals and WALs before removal.
func ensureNoOriginalAux(path string) error {
	for _, suffix := range []string{"-wal", "-journal"} {
		info, err := os.Stat(path + suffix)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return ErrCorrupt
		}
		if info.Size() != 0 {
			return ErrCorrupt
		}
	}
	for _, suffix := range []string{"-wal", "-journal", "-shm"} {
		if err := os.Remove(path + suffix); err != nil && !errors.Is(err, os.ErrNotExist) {
			return ErrCorrupt
		}
	}
	return nil
}
