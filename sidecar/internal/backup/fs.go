package backup

import (
	"errors"
	"os"
	"path/filepath"
	"syscall"

	"golang.org/x/sys/unix"
)

// probe permite a las pruebas cortar o hacer fallar las operaciones de disco.
// En producción es nil. Los errores de «despues-renombrar» y «despues-borrar»
// se ignoran: la operación ya ocurrió.
var probe func(op, path string) error

// errRenamedUnsynced indica que el renombrado ya ocurrió en disco, pero no se
// pudo confirmar con fsync. Quien lo recibe debe mirar el disco, no suponer que
// el archivo sigue en el origen.
var errRenamedUnsynced = errors.New("el archivo se movió sin sincronizar")

func inject(op, path string) error {
	if probe == nil {
		return nil
	}
	return probe(op, path)
}

func syncEntry(path string) error {
	if inject("antes-sync", path) != nil {
		return safeErr("no se pudo sincronizar")
	}
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return safeErr("no se pudo sincronizar")
	}
	syncErr := f.Sync()
	closeErr := f.Close()
	if syncErr != nil || closeErr != nil || inject("despues-sync", path) != nil {
		return safeErr("no se pudo sincronizar")
	}
	return nil
}

func syncDir(path string) error { return syncEntry(path) }

func syncFile(path string) error { return syncEntry(path) }

// renameNoReplace sincroniza origen y carpeta, y renombra sin pisar el destino.
func renameNoReplace(from, to string) error {
	if err := syncEntry(from); err != nil {
		return err
	}
	if err := syncDir(filepath.Dir(from)); err != nil {
		return err
	}
	if inject("antes-renombrar", from) != nil {
		return safeErr("no se pudo renombrar")
	}
	err := renameExclusive(from, to)
	if errors.Is(err, unix.EEXIST) {
		return safeErr("el destino ya existe")
	}
	if errors.Is(err, unix.ENOTSUP) || errors.Is(err, unix.EINVAL) || errors.Is(err, unix.ENOSYS) {
		if _, statErr := os.Lstat(to); statErr == nil {
			return safeErr("el destino ya existe")
		} else if !errors.Is(statErr, os.ErrNotExist) {
			return safeErr("no se pudo renombrar")
		}
		err = os.Rename(from, to)
	}
	if err != nil {
		return safeErr("no se pudo renombrar")
	}
	_ = inject("despues-renombrar", from)
	if err := syncDir(filepath.Dir(from)); err != nil {
		return errRenamedUnsynced
	}
	if err := syncDir(filepath.Dir(to)); err != nil {
		return errRenamedUnsynced
	}
	return nil
}

// writeFileExclusive crea un archivo privado nuevo y lo sincroniza.
func writeFileExclusive(path string, data []byte) error {
	if _, exists, err := lstatRegular(path); err != nil {
		return err
	} else if exists {
		return safeErr("el archivo ya existe")
	} else if pathExists(path) {
		return safeErr("el archivo ya existe")
	}
	parent := filepath.Dir(path)
	if err := syncDir(parent); err != nil {
		return err
	}
	if inject("antes-crear", path) != nil {
		return safeErr("no se pudo escribir un archivo")
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL|syscall.O_NOFOLLOW, 0600)
	if err != nil {
		return safeErr("no se pudo escribir un archivo")
	}
	writeErr := inject("despues-crear", path)
	if writeErr == nil {
		writeErr = inject("antes-escribir", path)
	}
	if writeErr == nil {
		_, writeErr = f.Write(data)
	}
	if writeErr == nil {
		writeErr = inject("despues-escribir", path)
	}
	if writeErr == nil {
		writeErr = f.Chmod(0600)
	}
	if writeErr == nil {
		writeErr = inject("antes-sync", path)
	}
	if writeErr == nil {
		writeErr = f.Sync()
	}
	if writeErr == nil {
		writeErr = inject("despues-sync", path)
	}
	closeErr := f.Close()
	if writeErr != nil || closeErr != nil {
		_ = os.Remove(path)
		return safeErr("no se pudo escribir un archivo")
	}
	return syncDir(parent)
}

// safeReplaceFile escribe un temporal sincronizado y lo coloca con os.Rename
// (atómico), sincronizando después la carpeta. Solo para cuenta-actual,
// data-generation e info.json; las bases nunca se pisan con esta función.
func safeReplaceFile(path string, data []byte) error {
	parent := filepath.Dir(path)
	base := filepath.Base(path)
	temp := filepath.Join(parent, "."+base+".nuevo")
	if info, err := os.Lstat(path); err == nil {
		if !info.Mode().IsRegular() || info.Mode()&os.ModeSymlink != 0 {
			return safeErr("archivo no válido")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return safeErr("no se pudo leer un archivo")
	}
	if pathExists(temp) {
		if err := removeIfExists(temp); err != nil {
			return err
		}
	}
	if err := writeFileExclusive(temp, data); err != nil {
		return err
	}
	if inject("antes-renombrar", temp) != nil {
		_ = removeIfExists(temp)
		return safeErr("no se pudo renombrar")
	}
	if err := os.Rename(temp, path); err != nil {
		_ = removeIfExists(temp)
		return safeErr("no se pudo renombrar")
	}
	_ = inject("despues-renombrar", temp)
	if err := syncDir(parent); err != nil {
		return err
	}
	return nil
}

// removePathTree quita un archivo, enlace o carpeta sin seguir enlaces simbólicos.
func removePathTree(path string) error {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return safeErr("no se pudo borrar")
	}
	if inject("antes-borrar", path) != nil {
		return safeErr("no se pudo borrar")
	}
	defer func() { _ = inject("despues-borrar", path) }()
	if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return safeErr("no se pudo borrar")
		}
		return nil
	}
	if err := os.RemoveAll(path); err != nil {
		return safeErr("no se pudo borrar")
	}
	return nil
}

func copyStringMap(in map[string]int64) map[string]int64 {
	out := make(map[string]int64, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}

func sameCounts(a, b map[string]int64) bool {
	if len(a) != len(b) {
		return false
	}
	for k, v := range a {
		if b[k] != v {
			return false
		}
	}
	return true
}

func fileNameSafe(name string) bool {
	return name != "" && filepath.Base(name) == name && name != "." && name != ".."
}
