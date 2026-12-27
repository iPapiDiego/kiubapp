package securedb

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
)

// relocateLegacyAux associates clear-text journals with the retained original.
func relocateLegacyAux(path string, emptyActive bool) error {
	movedWAL := false
	for _, s := range []string{"-wal", "-journal"} {
		src := path + s
		info, err := os.Stat(src)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return ErrCorrupt
		}
		if info.Size() == 0 {
			if err = removeEmpty(src); err != nil {
				return err
			}
			continue
		}
		legacy, err := isPlainAux(src, s)
		if err != nil {
			return err
		}
		if !legacy {
			if emptyActive {
				return ErrCorrupt
			}
			// An encrypted journal or WAL belongs to the active database.
			continue
		}
		target := path + ".plain" + s
		if exists(target) {
			if err = removeEmpty(target); err != nil {
				return err
			}
		}
		if err = rename(src, target); err != nil {
			return err
		}
		if s == "-wal" {
			movedWAL = true
		}
	}
	if movedWAL {
		if err := os.Remove(path + "-shm"); err != nil && !errors.Is(err, os.ErrNotExist) {
			return ErrCorrupt
		}
	}
	return nil
}

func isPlainAux(path, suffix string) (bool, error) {
	f, err := os.Open(path)
	if err != nil {
		return false, ErrCorrupt
	}
	defer f.Close()
	var b [8]byte
	_, err = io.ReadFull(f, b[:])
	if err != nil {
		return false, ErrCorrupt
	}
	if suffix == "-wal" {
		return bytes.Equal(b[:4], []byte{0x37, 0x7f, 0x06, 0x82}) || bytes.Equal(b[:4], []byte{0x37, 0x7f, 0x06, 0x83}), nil
	}
	return bytes.Equal(b[:], []byte{0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7}) || bytes.Equal(b[:], make([]byte, 8)), nil
}

func validateImmutable(ctx context.Context, path string, key Key) error {
	db, err := openContext(ctx, path, key, Options{ReadOnly: true, MaxConns: 1, immutable: true})
	if err != nil {
		return err
	}
	return db.Close()
}
