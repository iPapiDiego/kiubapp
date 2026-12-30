package backup

import (
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

const (
	copyDirName      = "copia"
	copyFileName     = "chats.db"
	pendingName      = "chats.db.copiando"
	copyBackupName   = "chats.db.anterior"
	infoName         = "info.json"
	requestName      = "restaurar"
	pointerName      = "restaurando.json"
	pointerTempName  = "restaurando.json.nuevo"
	skipName         = "sin-copia"
	accountName      = "cuenta-actual"
	generationName   = "data-generation"
	restoringName    = "chats.db.restaurando"
	restoreAsidePref = "antes-de-restaurar-"
)

func basePath(dir string) string        { return filepath.Join(dir, copyFileName) }
func copyDir(dir string) string         { return filepath.Join(dir, copyDirName) }
func copyPath(dir string) string        { return filepath.Join(copyDir(dir), copyFileName) }
func pendingPath(dir string) string     { return filepath.Join(copyDir(dir), pendingName) }
func copyBackupPath(dir string) string  { return filepath.Join(copyDir(dir), copyBackupName) }
func infoPath(dir string) string        { return filepath.Join(copyDir(dir), infoName) }
func requestPath(dir string) string     { return filepath.Join(copyDir(dir), requestName) }
func pointerPath(dir string) string     { return filepath.Join(copyDir(dir), pointerName) }
func pointerTempPath(dir string) string { return filepath.Join(copyDir(dir), pointerTempName) }
func skipPath(dir string) string        { return filepath.Join(copyDir(dir), skipName) }
func accountPath(dir string) string     { return filepath.Join(dir, accountName) }
func generationPath(dir string) string  { return filepath.Join(dir, generationName) }
func restoringPath(dir string) string   { return filepath.Join(dir, restoringName) }
func asidePath(dir, name string) string { return filepath.Join(dir, name) }

var auxSuffixes = []string{"-wal", "-shm", "-journal"}

// safeErr returns a generic error with no paths, keys or message contents.
func safeErr(message string) error { return errors.New(message) }

func lstatRegular(path string) (os.FileInfo, bool, error) {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, safeErr("no se pudo leer un archivo")
	}
	if !info.Mode().IsRegular() || info.Mode()&os.ModeSymlink != 0 {
		return nil, false, safeErr("archivo no válido")
	}
	return info, true, nil
}

func lstatDir(path string) (os.FileInfo, bool, error) {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, safeErr("no se pudo leer una carpeta")
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return nil, false, safeErr("carpeta no válida")
	}
	return info, true, nil
}

func pathExists(path string) bool {
	_, err := os.Lstat(path)
	return err == nil
}

// copyDirExists comprueba que copia/ sea una carpeta real, sin seguir enlaces.
func copyDirExists(dir string) (bool, error) {
	_, exists, err := lstatDir(copyDir(dir))
	return exists, err
}

func lstatCopyFile(dir, name string) (os.FileInfo, bool, error) {
	exists, err := copyDirExists(dir)
	if err != nil {
		return nil, false, err
	}
	if !exists {
		return nil, false, nil
	}
	return lstatRegular(filepath.Join(copyDir(dir), name))
}

func ensurePrivateDir(path string, mode os.FileMode) error {
	if _, exists, err := lstatDir(path); err != nil {
		return err
	} else if exists {
		if err := os.Chmod(path, mode); err != nil {
			return safeErr("no se pudo preparar una carpeta")
		}
		return nil
	}
	if err := os.Mkdir(path, mode); err != nil {
		if errors.Is(err, os.ErrExist) {
			_, exists, lerr := lstatDir(path)
			if lerr != nil || !exists {
				return safeErr("no se pudo preparar una carpeta")
			}
			return nil
		}
		return safeErr("no se pudo crear una carpeta")
	}
	if err := os.Chmod(path, mode); err != nil {
		_ = os.Remove(path)
		return safeErr("no se pudo preparar una carpeta")
	}
	if err := syncDir(filepath.Dir(path)); err != nil {
		return err
	}
	return nil
}

func removeIfExists(path string) error {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return safeErr("no se pudo borrar un archivo")
	}
	if inject("antes-borrar", path) != nil {
		return safeErr("no se pudo borrar un archivo")
	}
	defer func() { _ = inject("despues-borrar", path) }()
	if info.Mode()&os.ModeSymlink != 0 {
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return safeErr("no se pudo borrar un archivo")
		}
		return nil
	}
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return safeErr("no se pudo borrar un archivo")
	}
	return nil
}

func clearAux(base string) error {
	for _, suffix := range auxSuffixes {
		if err := removeIfExists(base + suffix); err != nil {
			return err
		}
	}
	return nil
}

type generationState int

const (
	generationMissing generationState = iota
	generationValid
	generationInvalid
)

func readGenerationState(dir string) (int, generationState, error) {
	info, exists, err := lstatRegular(generationPath(dir))
	if err != nil {
		return 0, generationInvalid, err
	}
	if !exists {
		return 0, generationMissing, nil
	}
	raw, err := os.ReadFile(generationPath(dir))
	if err != nil {
		return 0, generationInvalid, safeErr("no se pudo leer la generación")
	}
	if info.Size() > 32 {
		return 0, generationInvalid, nil
	}
	value, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil {
		return 0, generationInvalid, nil
	}
	return value, generationValid, nil
}

func readAccount(dir string) (string, error) {
	_, exists, err := lstatRegular(accountPath(dir))
	if err != nil || !exists {
		return "", err
	}
	raw, err := os.ReadFile(accountPath(dir))
	if err != nil {
		return "", safeErr("no se pudo leer la cuenta")
	}
	if len(raw) > 128 {
		return "", safeErr("no se pudo leer la cuenta")
	}
	return strings.TrimSpace(string(raw)), nil
}
