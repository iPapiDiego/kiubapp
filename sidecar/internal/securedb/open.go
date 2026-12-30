package securedb

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"syscall"

	"github.com/ncruces/go-sqlite3"
	"github.com/ncruces/go-sqlite3/driver"
	"github.com/ncruces/go-sqlite3/vfs"
)

// Options configures the connection pool and SQLite journal mode.
type Options struct {
	ReadOnly  bool
	WAL       bool
	MaxConns  int
	immutable bool
}

func uri(path string, encrypted, readOnly bool) string {
	p, _ := filepath.Abs(path)
	u := url.URL{Scheme: "file", Path: p}
	q := u.Query()
	if encrypted {
		q.Set("vfs", "kiubapp-adiantum")
	} else {
		q.Set("vfs", "kiubapp-private")
		q.Add("_pragma", "busy_timeout(5000)")
		q.Add("_pragma", "temp_store(MEMORY)")
	}
	if readOnly {
		q.Set("mode", "ro")
	} else {
		q.Set("mode", "rwc")
	}
	q.Set("_txlock", "deferred")
	u.RawQuery = q.Encode()
	return u.String()
}

// Open creates a pool whose every connection is initialized with the key and safety pragmas.
func Open(path string, key Key, opts Options) (*sql.DB, error) {
	return openContext(context.Background(), path, key, opts)
}

func openContext(ctx context.Context, path string, key Key, opts Options) (*sql.DB, error) {
	PrivateUmask()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if key == (Key{}) {
		return nil, ErrKey
	}
	if !opts.ReadOnly {
		f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
		if err == nil {
			_ = f.Close()
		} else if !errors.Is(err, os.ErrExist) {
			if errors.Is(err, syscall.ENOSPC) {
				return nil, ErrNoSpace
			}
			return nil, errors.New("no se pudo abrir la base")
		}
	}
	absolute, err := filepath.Abs(path)
	if err != nil {
		return nil, errors.New("no se pudo abrir la base")
	}
	path = absolute
	dsn := uri(path, true, opts.ReadOnly)
	if opts.immutable {
		dsn += "&immutable=1"
	}
	db, err := driver.Open(dsn, func(c *sqlite3.Conn) error {
		unlock := lockPath(path)
		defer unlock()
		if !opts.immutable {
			if err := secureAuxPermissions(path); err != nil {
				return err
			}
		}
		file, err := c.FileControl("main", sqlite3.FCNTL_FILE_POINTER)
		if err != nil {
			return classifyError(ctx, err, true)
		}
		if wrapped, ok := file.(vfs.FileUnwrap); ok {
			file = wrapped.Unwrap()
		}
		f, ok := file.(vfs.FilePragma)
		if !ok {
			return errors.New("controlador de cifrado incompatible")
		}
		if _, err := f.Pragma("key", string(key[:])); err != nil {
			return ErrKey
		}
		// Shared memory is created internally by SQLite, so reserve it privately.
		createdSHM := false
		if !opts.immutable {
			f, e := os.OpenFile(path+"-shm", os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
			if e == nil {
				createdSHM = true
				_ = f.Close()
			} else if !errors.Is(e, os.ErrExist) {
				return errors.New("no se pudo preparar la memoria compartida")
			}
		}
		if err := c.Exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY; SELECT count(*) FROM sqlite_schema"); err != nil {
			if createdSHM {
				_ = os.Remove(path + "-shm")
			}
			return classifyError(ctx, err, true)
		}
		if createdSHM && !opts.WAL && !exists(path+"-wal") {
			_ = os.Remove(path + "-shm")
			createdSHM = false
		}
		if opts.WAL && !opts.ReadOnly {
			for _, suffix := range []string{"-wal", "-shm"} {
				file, err := os.OpenFile(path+suffix, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
				if err == nil {
					_ = file.Close()
				} else if !errors.Is(err, os.ErrExist) {
					return errors.New("no se pudo preparar WAL")
				}
			}
			if err := c.Exec("PRAGMA journal_mode=WAL"); err != nil {
				return classifyError(ctx, err, true)
			}
		}
		return nil
	})
	if err != nil {
		if errors.Is(err, ErrKey) || errors.Is(err, ErrBusy) || errors.Is(err, ErrNoSpace) ||
			errors.Is(err, ErrCorrupt) || errors.Is(err, context.Canceled) ||
			errors.Is(err, context.DeadlineExceeded) {
			return nil, err
		}
		return nil, errors.New("no se pudo abrir la base")
	}
	if opts.MaxConns > 0 {
		db.SetMaxOpenConns(opts.MaxConns)
		db.SetMaxIdleConns(opts.MaxConns)
	}
	if err = db.PingContext(ctx); err != nil {
		_ = db.Close()
		return nil, classifyError(ctx, err, true)
	}
	return db, nil
}
