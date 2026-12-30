package backup

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/hex"
	"errors"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"syscall"

	"github.com/ncruces/go-sqlite3"
	"whatsapp-app/sidecar/internal/securedb"
)

func isPlaintext(path string) (bool, error) {
	info, exists, err := lstatRegular(path)
	if err != nil || !exists || info.Size() < 16 {
		return false, err
	}
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return false, safeErr("no se pudo leer la base")
	}
	defer f.Close()
	var header [16]byte
	n, err := io.ReadFull(f, header[:])
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) && !errors.Is(err, io.EOF) {
		return false, safeErr("no se pudo leer la base")
	}
	return n == 16 && bytes.Equal(header[:], []byte("SQLite format 3\x00")), nil
}

func secureURI(path string, key securedb.Key) string {
	absolute, _ := filepath.Abs(path)
	u := url.URL{Scheme: "file", Path: absolute}
	q := u.Query()
	q.Set("vfs", "kiubapp-adiantum")
	q.Set("hexkey", hex.EncodeToString(key[:]))
	q.Set("mode", "rwc")
	u.RawQuery = q.Encode()
	return u.String()
}

// copySQLite copia la base abierta en src a dst cifrada con la misma clave.
func copySQLite(ctx context.Context, src *sql.DB, dst string, key securedb.Key) error {
	if _, exists, err := lstatRegular(dst); err != nil {
		return err
	} else if exists || pathExists(dst) {
		return safeErr("el destino ya existe")
	}
	conn, err := src.Conn(ctx)
	if err != nil {
		return mapCopyError(ctx, err)
	}
	copyErr := conn.Raw(func(dc any) error {
		raw, ok := dc.(interface{ Raw() *sqlite3.Conn })
		if !ok {
			return safeErr("controlador incompatible")
		}
		c := raw.Raw()
		old := c.SetInterrupt(ctx)
		defer c.SetInterrupt(old)
		return c.Backup("main", secureURI(dst, key))
	})
	_ = conn.Close()
	if copyErr != nil {
		return mapCopyError(ctx, copyErr)
	}
	if info, exists, lerr := lstatRegular(dst); lerr != nil || !exists || info.Size() == 0 {
		return safeErr("la copia no se creó")
	}
	out, err := securedb.Open(dst, key, securedb.Options{MaxConns: 1})
	if err != nil {
		return mapCopyError(ctx, err)
	}
	_, execErr := out.ExecContext(ctx, "PRAGMA journal_mode=DELETE")
	closeErr := out.Close()
	if execErr == nil {
		execErr = closeErr
	}
	if execErr != nil {
		return mapCopyError(ctx, execErr)
	}
	if err := os.Chmod(dst, 0600); err != nil {
		return safeErr("no se pudo proteger la copia")
	}
	return nil
}
