package securedb

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"golang.org/x/sys/unix"
)

func step(ctx context.Context, h Hooks, name string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if h.Step != nil {
		if err := h.Step(name); err != nil {
			return fmt.Errorf("paso %s: %w", name, err)
		}
	}
	return nil
}
func exists(path string) bool { _, err := os.Stat(path); return err == nil }
func nonEmpty(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Size() > 0
}
func plain(path string) (bool, error) {
	f, err := os.Open(path)
	if err != nil {
		return false, err
	}
	defer f.Close()
	var b [16]byte
	n, err := io.ReadFull(f, b[:])
	if err != nil && err != io.EOF && err != io.ErrUnexpectedEOF {
		return false, err
	}
	return n == 16 && bytes.Equal(b[:], []byte("SQLite format 3\x00")), nil
}
func clearFiles(path string) error {
	for _, s := range []string{"-wal", "-shm", "-journal", ""} {
		if err := os.Remove(path + s); err != nil && !errors.Is(err, os.ErrNotExist) {
			return errors.New("no se pudo borrar un archivo")
		}
	}
	return nil
}

// Remove deletes a database and its migration artifacts.
func Remove(path string) error {
	for _, s := range []string{"", ".plain", ".encrypting"} {
		if err := clearFiles(path + s); err != nil {
			return err
		}
	}
	return nil
}
func syncPath(path string) error {
	for _, p := range []string{path, filepath.Dir(path)} {
		f, err := os.Open(p)
		if err != nil {
			return errors.New("no se pudo sincronizar")
		}
		err = f.Sync()
		_ = f.Close()
		if err != nil {
			return errors.New("no se pudo sincronizar")
		}
	}
	return nil
}

// rename moves a file without ever replacing an existing destination.
func rename(from, to string) error {
	if err := syncPath(from); err != nil {
		return err
	}
	err := renameExclusive(from, to)
	if errors.Is(err, unix.EEXIST) {
		return ErrConflict
	}
	if errors.Is(err, unix.ENOTSUP) || errors.Is(err, unix.EINVAL) || errors.Is(err, unix.ENOSYS) {
		_, statErr := os.Lstat(to)
		if statErr == nil {
			return ErrConflict
		}
		if !errors.Is(statErr, os.ErrNotExist) {
			return errors.New("no se pudo activar la migración")
		}
		err = os.Rename(from, to)
	}
	if err != nil {
		return errors.New("no se pudo activar la migración")
	}
	return syncDirectory(filepath.Dir(to))
}
func syncDirectory(path string) error {
	d, err := os.Open(path)
	if err != nil {
		return errors.New("no se pudo sincronizar")
	}
	defer d.Close()
	if d.Sync() != nil {
		return errors.New("no se pudo sincronizar")
	}
	return nil
}
func openPlain(path string, ro bool) (*sql.DB, error) {
	db, err := sql.Open("sqlite3", uri(path, false, ro))
	if err != nil {
		return nil, errors.New("no se pudo abrir la base")
	}
	db.SetMaxOpenConns(1)
	return db, nil
}
func clearAux(path string) error {
	for _, s := range []string{"-wal", "-shm", "-journal"} {
		if e := os.Remove(path + s); e != nil && !errors.Is(e, os.ErrNotExist) {
			return errors.New("no se pudo borrar un archivo")
		}
	}
	return nil
}
