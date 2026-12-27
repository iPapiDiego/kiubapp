package securedb

import (
	"context"
	"errors"
	"os"
	"path/filepath"

	"github.com/ncruces/go-sqlite3"
)

func migratePlain(ctx context.Context, path string, key Key, h Hooks, info os.FileInfo) (Result, error) {
	if e := ctx.Err(); e != nil {
		return Fresh, e
	}
	// A leftover copy from an interrupted attempt must not count against space:
	// the plaintext original from which it will be copied is still at path.
	if e := clearFiles(path + ".encrypting"); e != nil {
		return Fresh, e
	}
	free := h.FreeBytes
	if free == nil {
		free = AvailableBytes
	}
	size := uint64(info.Size())
	if w, e := os.Stat(path + "-wal"); e == nil {
		size += uint64(w.Size())
	}
	n, e := free(filepath.Dir(path))
	if e != nil {
		return Fresh, classifyError(ctx, e, false)
	}
	if e = ctx.Err(); e != nil {
		return Fresh, e
	}
	if n < size {
		return Fresh, ErrNoSpace
	}
	if e = recoverPlain(ctx, path); e != nil {
		return Fresh, e
	}
	src, e := openPlain(path, true)
	if e != nil {
		return Fresh, e
	}
	defer src.Close()
	if e = integrity(ctx, src); e != nil {
		return Fresh, e
	}
	counts, fk, e := measure(ctx, src)
	if e != nil {
		return Fresh, classifyError(ctx, e, false)
	}
	if e = step(ctx, h, "copy"); e != nil {
		return Fresh, e
	}
	if e = clearFiles(path + ".encrypting"); e != nil {
		return Fresh, e
	}
	if e = copyEncrypted(ctx, path, key); e != nil {
		return Fresh, e
	}
	if e = step(ctx, h, "verify"); e != nil {
		return Fresh, e
	}
	if e = verify(ctx, path+".encrypting", key, counts, fk); e != nil {
		return Fresh, e
	}
	if e = step(ctx, h, "sync"); e != nil {
		return Fresh, e
	}
	if e = src.Close(); e != nil {
		return Fresh, classifyError(ctx, e, false)
	}
	return activate(ctx, path, key, h, counts, fk)
}

func copyEncrypted(ctx context.Context, path string, key Key) error {
	dst, e := openContext(ctx, path+".encrypting", key, Options{MaxConns: 1})
	if e != nil {
		_ = clearFiles(path + ".encrypting")
		return classifyError(ctx, e, false)
	}
	conn, e := dst.Conn(ctx)
	if e == nil {
		e = conn.Raw(func(dc any) error {
			raw, ok := dc.(interface{ Raw() *sqlite3.Conn })
			if !ok {
				return errors.New("controlador incompatible")
			}
			c := raw.Raw()
			old := c.SetInterrupt(ctx)
			defer c.SetInterrupt(old)
			return c.Restore("main", uri(path, false, true))
		})
		_ = conn.Close()
	}
	if e == nil {
		_, e = dst.ExecContext(ctx, "PRAGMA journal_mode=DELETE")
	}
	if closeErr := dst.Close(); e == nil {
		e = closeErr
	}
	if e != nil {
		_ = clearFiles(path + ".encrypting")
		return classifyError(ctx, e, false)
	}
	return nil
}

func activate(ctx context.Context, path string, key Key, h Hooks, counts map[string]int64, fk int64) (Result, error) {
	if e := ensureNoOriginalAux(path); e != nil {
		return Fresh, e
	}
	if e := syncPath(path + ".encrypting"); e != nil {
		return Fresh, e
	}
	if e := step(ctx, h, "keep-original"); e != nil {
		return Fresh, e
	}
	if e := rename(path, path+".plain"); e != nil {
		return Fresh, e
	}
	if e := step(ctx, h, "activate"); e != nil {
		return Fresh, e
	}
	if e := rename(path+".encrypting", path); e != nil {
		return Fresh, e
	}
	if e := step(ctx, h, "reopen"); e != nil {
		return Fresh, e
	}
	if e := verify(ctx, path, key, counts, fk); e != nil {
		return Fresh, e
	}
	if e := step(ctx, h, "remove-original"); e != nil {
		return Fresh, e
	}
	if e := clearFiles(path + ".plain"); e != nil {
		return Fresh, e
	}
	if e := clearAux(path + ".encrypting"); e != nil {
		return Fresh, e
	}
	return Migrated, nil
}
