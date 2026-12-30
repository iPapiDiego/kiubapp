package backup

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
)

func status(dir string) (*Info, error) {
	if dir == "" {
		return nil, nil
	}
	info, err := readCopyInfo(dir)
	if err != nil || info == nil || info.Account == "" {
		return nil, nil
	}
	account, err := readAccount(dir)
	if err != nil || account == "" || account != info.Account {
		return nil, nil
	}
	return info, nil
}

func markAccount(dir, epoch string) error {
	if dir == "" || epoch == "" || len(epoch) > 128 || strings.ContainsAny(epoch, "\r\n/\\") {
		return safeErr("no se pudo guardar la cuenta")
	}
	if current, err := readAccount(dir); err == nil && current == epoch {
		return nil
	}
	if err := safeReplaceFile(accountPath(dir), []byte(epoch)); err != nil {
		_ = removeIfExists(accountPath(dir))
		warnTechnical("no se pudo guardar la cuenta actual")
		return safeErr("no se pudo guardar la cuenta")
	}
	return nil
}

func clearAccount(dir string) error {
	if dir == "" {
		return nil
	}
	var failed bool
	for _, path := range []string{accountPath(dir), filepath.Join(dir, "."+accountName+".nuevo"), filepath.Join(dir, "."+generationName+".nuevo")} {
		if err := removeIfExists(path); err != nil {
			failed = true
		}
	}
	if failed {
		return safeErr("no se pudo borrar la cuenta")
	}
	return nil
}

func removeAll(dir string) error {
	if dir == "" {
		return nil
	}
	entries, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return safeErr("no se pudieron borrar las copias")
	}
	var firstErr error
	record := func(err error) {
		if err != nil && firstErr == nil {
			firstErr = err
		}
	}
	for _, entry := range entries {
		name := entry.Name()
		if name == copyDirName || strings.HasPrefix(name, restoreAsidePref) {
			record(removePathTree(asidePath(dir, name)))
		}
	}
	record(clearRestoreTemp(dir))
	record(removeIfExists(filepath.Join(dir, "."+accountName+".nuevo")))
	record(removeIfExists(filepath.Join(dir, "."+generationName+".nuevo")))
	if firstErr != nil {
		return safeErr("no se pudieron borrar las copias")
	}
	_ = syncDir(dir)
	return nil
}
