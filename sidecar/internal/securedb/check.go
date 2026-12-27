package securedb

import (
	"context"
	"errors"
	"os"
)

// Check verifies the main database without creating or modifying any files.
// A pending WAL or rollback journal can contain newer pages, so definitive
// validation is deferred to Migrate except when the main file identifies a
// wrong key.
func Check(ctx context.Context, path string, key Key) error {
	defer clear(key[:])
	if key == (Key{}) {
		return ErrKey
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	info, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil || !info.Mode().IsRegular() {
		return ErrCorrupt
	}
	if info.Size() == 0 {
		return nil
	}
	isPlain, err := plain(path)
	if err != nil {
		return ErrCorrupt
	}
	if isPlain {
		original, err := os.Stat(path + ".plain")
		if err == nil && !os.SameFile(info, original) {
			return ErrConflict
		}
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return ErrCorrupt
		}
		return nil
	}
	err = validateImmutable(ctx, path, key)
	if err == nil || errors.Is(err, ErrKey) {
		return err
	}
	for _, suffix := range []string{"-wal", "-journal"} {
		if aux, e := os.Stat(path + suffix); e == nil && aux.Size() > 0 {
			return nil
		}
	}
	return err
}
