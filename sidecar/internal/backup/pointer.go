package backup

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

var errPointerInvalid = errors.New("apunte de restauración ilegible")

type restorePointer struct {
	Folder string `json:"folder"`
}

func readPointerFolder(dir string) (string, error) {
	_, exists, err := lstatRegular(pointerPath(dir))
	if err != nil {
		return "", err
	}
	if !exists {
		return "", errPointerInvalid
	}
	raw, err := os.ReadFile(pointerPath(dir))
	if err != nil || len(raw) > 4096 {
		return "", errPointerInvalid
	}
	var pointer restorePointer
	if err := json.Unmarshal(raw, &pointer); err != nil {
		return "", errPointerInvalid
	}
	if !fileNameSafe(pointer.Folder) || !strings.HasPrefix(pointer.Folder, restoreAsidePref) {
		return "", errPointerInvalid
	}
	return pointer.Folder, nil
}

func writePointer(dir, folder string) error {
	data, err := json.Marshal(restorePointer{Folder: folder})
	if err != nil {
		return safeErr("no se pudo apuntar la restauración")
	}
	if pathExists(pointerPath(dir)) {
		return safeErr("ya hay una restauración en curso")
	}
	temp := pointerTempPath(dir)
	if pathExists(temp) {
		if err := removeIfExists(temp); err != nil {
			return err
		}
	}
	if err := writeFileExclusive(temp, data); err != nil {
		return err
	}
	if err := renameNoReplace(temp, pointerPath(dir)); err != nil {
		if errors.Is(err, errRenamedUnsynced) {
			return errKeepPending
		}
		_ = removeIfExists(temp)
		return safeErr("no se pudo apuntar la restauración")
	}
	return nil
}

func uniqueAsideName(dir string) (string, error) {
	stamp := time.Now().UTC().Format("20060102T150405Z")
	base := restoreAsidePref + stamp
	for n := 1; n < 10000; n++ {
		name := base
		if n > 1 {
			name = base + "-" + strconv.Itoa(n)
		}
		_, err := os.Lstat(asidePath(dir, name))
		if errors.Is(err, os.ErrNotExist) {
			return name, nil
		}
		if err != nil {
			return "", safeErr("no se pudo preparar la restauración")
		}
	}
	return "", safeErr("no se pudo preparar la restauración")
}

var activeNames = []string{"chats.db", "chats.db-wal", "chats.db-shm", "chats.db-journal"}

// returnAside devuelve al directorio activo todo activeNames que esté en la
// carpeta apartada, guiándose por el disco y confirmando con fsync (D1).
func returnAside(dir, folder string) bool {
	_, folderExists, err := lstatDir(folder)
	if err != nil {
		return false
	}
	if folderExists {
		for _, name := range activeNames {
			from := filepath.Join(folder, name)
			_, exists, err := lstatRegular(from)
			if err != nil {
				return false
			}
			if !exists {
				continue
			}
			to := filepath.Join(dir, name)
			if pathExists(to) {
				return false
			}
			if err := renameNoReplace(from, to); err != nil {
				return false
			}
		}
		for _, name := range activeNames {
			if pathExists(filepath.Join(folder, name)) {
				return false
			}
		}
		if err := syncDir(dir); err != nil {
			return false
		}
		if err := syncDir(folder); err != nil {
			return false
		}
		return true
	}
	return syncDir(dir) == nil
}

func setAsideFailure(dir, folder string) error {
	if !returnAside(dir, folder) {
		return errKeepPending
	}
	if err := removeIfExists(pointerPath(dir)); err != nil {
		return errKeepPending
	}
	_ = os.Remove(folder)
	_ = syncDir(dir)
	return safeErr("no se pudo preparar la restauración")
}

func setAsideForRestore(ctx context.Context, dir string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := ensurePrivateDir(copyDir(dir), 0700); err != nil {
		return err
	}
	folderName, err := uniqueAsideName(dir)
	if err != nil {
		return err
	}
	folder := asidePath(dir, folderName)
	if err := writePointer(dir, folderName); err != nil {
		if errors.Is(err, errKeepPending) {
			return errKeepPending
		}
		return err
	}
	if err := os.Mkdir(folder, 0700); err != nil {
		return setAsideFailure(dir, folder)
	}
	if err := os.Chmod(folder, 0700); err != nil {
		_ = os.Remove(folder)
		return setAsideFailure(dir, folder)
	}
	if err := syncDir(dir); err != nil {
		return setAsideFailure(dir, folder)
	}
	for _, name := range activeNames {
		if err := ctx.Err(); err != nil {
			return setAsideFailure(dir, folder)
		}
		from := filepath.Join(dir, name)
		_, exists, err := lstatRegular(from)
		if err != nil {
			return setAsideFailure(dir, folder)
		}
		if !exists {
			continue
		}
		to := filepath.Join(folder, name)
		if pathExists(to) {
			return setAsideFailure(dir, folder)
		}
		if err := renameNoReplace(from, to); err != nil {
			return setAsideFailure(dir, folder)
		}
	}
	if err := syncDir(dir); err != nil {
		return setAsideFailure(dir, folder)
	}
	if err := syncDir(folder); err != nil {
		return setAsideFailure(dir, folder)
	}
	return nil
}
