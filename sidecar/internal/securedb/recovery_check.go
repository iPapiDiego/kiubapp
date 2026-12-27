package securedb

import (
	"context"
	"database/sql"
	"strings"
)

// checkOriginal requires the recovered encrypted database to retain every
// original table and at least its original number of rows before deleting it.
func checkOriginal(ctx context.Context, encrypted *sql.DB, path string) error {
	original, err := openPlain(path, true)
	if err != nil {
		return classifyError(ctx, err, false)
	}
	defer original.Close()
	if err = integrity(ctx, original); err != nil {
		return err
	}
	if err = integrity(ctx, encrypted); err != nil {
		return err
	}
	want, _, err := measure(ctx, original)
	if err != nil {
		return classifyError(ctx, err, false)
	}
	got, _, err := measure(ctx, encrypted)
	if err != nil {
		return classifyError(ctx, err, false)
	}
	for table, count := range want {
		if strings.HasPrefix(table, "\x00") {
			continue
		}
		actual, ok := got[table]
		if !ok || actual < count {
			return ErrCorrupt
		}
	}
	return ctx.Err()
}

func validateOriginal(ctx context.Context, path string) error {
	ok, err := plain(path)
	if err != nil {
		return classifyError(ctx, err, false)
	}
	if !ok {
		return ErrCorrupt
	}
	db, err := openPlain(path, true)
	if err != nil {
		return classifyError(ctx, err, false)
	}
	defer db.Close()
	return integrity(ctx, db)
}
