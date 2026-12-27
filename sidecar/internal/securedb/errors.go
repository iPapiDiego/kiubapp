package securedb

import (
	"context"
	"errors"
	"syscall"

	"github.com/ncruces/go-sqlite3"
)

// classifyError returns safe, actionable categories without exposing paths or SQL.
func classifyError(ctx context.Context, err error, encrypted bool) error {
	if err == nil {
		return nil
	}
	if ctx != nil && ctx.Err() != nil {
		return ctx.Err()
	}
	switch {
	case errors.Is(err, context.Canceled):
		return context.Canceled
	case errors.Is(err, context.DeadlineExceeded):
		return context.DeadlineExceeded
	case errors.Is(err, ErrBusy), errors.Is(err, sqlite3.BUSY), errors.Is(err, sqlite3.LOCKED):
		return ErrBusy
	case errors.Is(err, ErrNoSpace), errors.Is(err, syscall.ENOSPC), errors.Is(err, sqlite3.FULL):
		return ErrNoSpace
	case errors.Is(err, ErrKey):
		return ErrKey
	case errors.Is(err, ErrCorrupt), errors.Is(err, sqlite3.CORRUPT):
		return ErrCorrupt
	case errors.Is(err, sqlite3.NOTADB):
		if encrypted {
			return ErrKey
		}
		return ErrCorrupt
	default:
		return errors.New("no se pudo acceder a la base de datos")
	}
}
