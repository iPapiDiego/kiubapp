package backup

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/ncruces/go-sqlite3"
	"whatsapp-app/sidecar/internal/securedb"
)

func tempUsable(ctx context.Context, path string, key securedb.Key) (bool, error) {
	info, exists, err := lstatRegular(path)
	if err != nil {
		return false, ErrBackup
	}
	if !exists || info.Size() == 0 {
		return false, nil
	}
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return false, ErrBackup
	}
	_ = f.Close()
	db, err := securedb.Open(path, key, securedb.Options{ReadOnly: true, MaxConns: 1})
	if err != nil {
		if ctx.Err() != nil {
			return false, ctx.Err()
		}
		if errors.Is(err, securedb.ErrKey) || errors.Is(err, securedb.ErrCorrupt) {
			return false, nil
		}
		return false, ErrBackup
	}
	defer db.Close()
	var check string
	if err := db.QueryRowContext(ctx, "PRAGMA integrity_check").Scan(&check); err != nil {
		if ctx.Err() != nil {
			return false, ctx.Err()
		}
		if errors.Is(err, sqlite3.CORRUPT) || errors.Is(err, sqlite3.NOTADB) || errors.Is(err, securedb.ErrCorrupt) {
			return false, nil
		}
		return false, ErrBackup
	}
	if check != "ok" {
		return false, nil
	}
	return true, nil
}

func pointerSafeToDiscard(dir string) bool {
	info, exists, err := lstatRegular(basePath(dir))
	if err != nil || !exists || info.Size() == 0 {
		return false
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false
	}
	for _, entry := range entries {
		name := entry.Name()
		if !strings.HasPrefix(name, restoreAsidePref) {
			continue
		}
		if entry.Type()&os.ModeSymlink != 0 || !entry.IsDir() {
			return false
		}
		folder := filepath.Join(dir, name)
		if _, hasBase, err := lstatRegular(filepath.Join(folder, copyFileName)); err != nil {
			return false
		} else if hasBase {
			continue
		}
		inner, err := os.ReadDir(folder)
		if err != nil || len(inner) > 0 {
			return false
		}
	}
	return true
}

func baseMatchesCopy(ctx context.Context, dir string, key securedb.Key) bool {
	copyInfo, exists, err := lstatCopyFile(dir, copyFileName)
	if err != nil || !exists || copyInfo.Size() == 0 {
		return false
	}
	base := basePath(dir)
	hadWAL := pathExists(base + "-wal")
	hadSHM := pathExists(base + "-shm")
	defer func() {
		if !hadWAL {
			_ = removeIfExists(base + "-wal")
		}
		if !hadSHM {
			_ = removeIfExists(base + "-shm")
		}
	}()
	copyDB, err := securedb.Open(copyPath(dir), key, securedb.Options{ReadOnly: true, MaxConns: 1})
	if err != nil {
		return false
	}
	defer copyDB.Close()
	if err := integrityCheck(ctx, copyDB); err != nil {
		return false
	}
	copyCounts, copyFK, err := measureDB(ctx, copyDB)
	if err != nil {
		return false
	}
	baseDB, err := securedb.Open(base, key, securedb.Options{ReadOnly: true, MaxConns: 1})
	if err != nil {
		return false
	}
	defer baseDB.Close()
	baseCounts, baseFK, err := measureDB(ctx, baseDB)
	if err != nil {
		return false
	}
	return baseFK == copyFK && sameCounts(baseCounts, copyCounts) && sameDBContents(ctx, baseDB, copyDB)
}

// returnOrphanAux devuelve auxiliares que ya no tienen base en la carpeta apartada.
// Comprueba todos los destinos antes de mover el primero; jamás pisa una entrada.
func returnOrphanAux(dir, folder string) bool {
	_, exists, err := lstatDir(folder)
	if err != nil {
		return false
	}
	if !exists {
		return true
	}
	_, hasBase, err := lstatRegular(filepath.Join(folder, copyFileName))
	if err != nil {
		return false
	}
	if hasBase {
		return true
	}
	type entry struct {
		name string
		info os.FileInfo
	}
	var entries []entry
	for _, name := range activeNames[1:] {
		info, present, err := lstatRegular(filepath.Join(folder, name))
		if err != nil || (present && pathExists(filepath.Join(dir, name))) {
			return false
		}
		if present {
			entries = append(entries, entry{name: name, info: info})
		}
	}
	var moved []entry
	rollback := func() {
		for i := len(moved) - 1; i >= 0; i-- {
			source := filepath.Join(folder, moved[i].name)
			target := filepath.Join(dir, moved[i].name)
			info, exists, err := lstatRegular(target)
			if err == nil && exists && os.SameFile(moved[i].info, info) && !pathExists(source) {
				_ = renameNoReplace(target, source)
			}
		}
	}
	for _, item := range entries {
		from, to := filepath.Join(folder, item.name), filepath.Join(dir, item.name)
		if err := renameNoReplace(from, to); err != nil {
			// Un fallo de sincronización puede ocurrir después del movimiento.
			if info, exists, statErr := lstatRegular(to); statErr == nil && exists && os.SameFile(item.info, info) {
				moved = append(moved, item)
			}
			rollback()
			return false
		}
		moved = append(moved, item)
	}
	if syncDir(dir) != nil || syncDir(folder) != nil {
		rollback()
		return false
	}
	return true
}

// baseUsable comprueba la base ya reunida con sus auxiliares sin dejar archivos nuevos.
func baseUsable(ctx context.Context, path string, key securedb.Key) (bool, error) {
	hadWAL, hadSHM := pathExists(path+"-wal"), pathExists(path+"-shm")
	defer func() {
		if !hadWAL {
			_ = removeIfExists(path + "-wal")
		}
		if !hadSHM {
			_ = removeIfExists(path + "-shm")
		}
	}()
	return tempUsable(ctx, path, key)
}

func recoverWithoutTemp(ctx context.Context, dir string, key securedb.Key, folder string) (bool, error) {
	base := basePath(dir)
	_, baseExists, err := lstatRegular(base)
	if err != nil {
		return false, ErrBackup
	}
	rolledBack := !baseExists
	done := false
	if rolledBack {
		// Solo se limpia el apunte si la carpeta realmente contenía una base.
		if _, exists, err := lstatDir(folder); err != nil || !exists {
			return false, ErrBackup
		}
		if _, exists, err := lstatRegular(filepath.Join(folder, copyFileName)); err != nil || !exists {
			return false, ErrBackup
		}
		if !returnAside(dir, folder) {
			return false, ErrBackup
		}
		// La base apartada ya estaba dañada antes del intento: conservarla sin
		// abrirla deja que el arranque informe su error original de clave o corrupción.
		if _, exists, err := lstatRegular(base); err != nil || !exists {
			return false, ErrBackup
		}
	} else {
		if !returnOrphanAux(dir, folder) {
			return false, ErrBackup
		}
		usable, err := baseUsable(ctx, base, key)
		if err != nil {
			if ctx.Err() != nil {
				return false, ctx.Err()
			}
			return false, ErrBackup
		}
		if !usable {
			// Si la carpeta ya no contiene base, la marcha atrás terminó antes
			// del corte: conservar la base original y dejar que arranque la diagnostique.
			_, folderExists, err := lstatDir(folder)
			if err != nil {
				return false, ErrBackup
			}
			if folderExists {
				if _, exists, err := lstatRegular(filepath.Join(folder, copyFileName)); err != nil || exists {
					return false, ErrBackup
				}
			}
			rolledBack = true
		} else {
			done = baseMatchesCopy(ctx, dir, key)
		}
	}
	if err := ctx.Err(); err != nil {
		return false, err
	}
	if err := clearRestoreTemp(dir); err != nil {
		return false, ErrBackup
	}
	if err := clearRestoreRequest(dir); err != nil {
		return false, ErrBackup
	}
	if rolledBack {
		_ = os.Remove(folder)
		_ = syncDir(dir)
	}
	return done, nil
}

func recoverWithTemp(ctx context.Context, dir string, key securedb.Key, folder, temp string) (bool, error) {
	if _, exists, err := lstatDir(folder); err != nil {
		return false, ErrBackup
	} else if !exists {
		if err := ensurePrivateDir(folder, 0700); err != nil {
			return false, ErrBackup
		}
	}
	for _, name := range activeNames {
		from := filepath.Join(dir, name)
		_, exists, err := lstatRegular(from)
		if err != nil {
			return false, ErrBackup
		}
		if !exists {
			continue
		}
		to := filepath.Join(folder, name)
		if pathExists(to) {
			return false, ErrBackup
		}
		if err := renameNoReplace(from, to); err != nil {
			return false, ErrBackup
		}
	}
	if pathExists(basePath(dir)) {
		return false, ErrBackup
	}
	if err := renameNoReplace(temp, basePath(dir)); err != nil {
		return false, ErrBackup
	}
	if err := syncDir(dir); err != nil {
		return false, ErrBackup
	}
	if err := clearRestoreRequest(dir); err != nil {
		return false, ErrBackup
	}
	return true, nil
}

func recoverRestorePointer(ctx context.Context, dir string, key securedb.Key) (bool, error) {
	folderName, err := readPointerFolder(dir)
	if err != nil {
		if errors.Is(err, errPointerInvalid) && pointerSafeToDiscard(dir) {
			_ = clearRestoreRequest(dir)
			_ = clearRestoreTemp(dir)
			return false, ErrBackup
		}
		return false, ErrBackup
	}
	folder := asidePath(dir, folderName)
	temp := restoringPath(dir)
	usable, err := tempUsable(ctx, temp, key)
	if err != nil {
		if ctx.Err() != nil {
			return false, ctx.Err()
		}
		return false, ErrBackup
	}
	if usable {
		return recoverWithTemp(ctx, dir, key, folder, temp)
	}
	return recoverWithoutTemp(ctx, dir, key, folder)
}
