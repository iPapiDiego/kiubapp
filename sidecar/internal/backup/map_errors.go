package backup

import (
	"context"
	"errors"
	"syscall"

	"github.com/ncruces/go-sqlite3"
	"whatsapp-app/sidecar/internal/securedb"
)

func stepHook(ctx context.Context, hooks Hooks, name string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if hooks.Step != nil {
		if err := hooks.Step(name); err != nil {
			return err
		}
	}
	return nil
}

func mapCopyError(ctx context.Context, err error) error {
	if ctx != nil && ctx.Err() != nil {
		return ctx.Err()
	}
	switch {
	case errors.Is(err, context.Canceled):
		return context.Canceled
	case errors.Is(err, context.DeadlineExceeded):
		return context.DeadlineExceeded
	case errors.Is(err, securedb.ErrNoSpace), errors.Is(err, syscall.ENOSPC), errors.Is(err, sqlite3.FULL):
		return securedb.ErrNoSpace
	case errors.Is(err, securedb.ErrKey):
		return ErrBackup
	default:
		return ErrBackup
	}
}

func mapEnsureError(ctx context.Context, err error, keyValidatedByCopy bool) error {
	if ctx != nil && ctx.Err() != nil {
		return ctx.Err()
	}
	switch {
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return err
	case errors.Is(err, securedb.ErrNoSpace):
		return securedb.ErrNoSpace
	case errors.Is(err, securedb.ErrKey):
		if keyValidatedByCopy {
			return ErrBackup
		}
		return securedb.ErrKey
	default:
		return ErrBackup
	}
}

func mapStepError(ctx context.Context, err error) error {
	if ctx != nil && ctx.Err() != nil {
		return ctx.Err()
	}
	return ErrBackup
}

func mapFreeError(ctx context.Context, err error) error {
	if ctx != nil && ctx.Err() != nil {
		return ctx.Err()
	}
	if errors.Is(err, securedb.ErrNoSpace) || errors.Is(err, syscall.ENOSPC) {
		return securedb.ErrNoSpace
	}
	return ErrBackup
}
