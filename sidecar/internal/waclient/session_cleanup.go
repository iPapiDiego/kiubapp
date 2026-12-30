package waclient

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
	"whatsapp-app/sidecar/internal/backup"
	"whatsapp-app/sidecar/internal/securedb"
)

// purgeLocalData borra la cuenta. Si quedan operaciones canceladas sin terminar,
// las espera un plazo y borra otra vez lo que hayan escrito. Las copias
// apartadas solo se borran cuando la persona cierra sesión.
func (c *Client) purgeLocalData(setAside bool) error {
	drained := c.operations.idle()
	straggling := false
	select {
	case <-drained:
	default:
		straggling = true
	}
	if err := c.purgeOnce(setAside); err != nil || !straggling {
		return err
	}
	timer := time.NewTimer(logoutDrainTimeout)
	defer timer.Stop()
	select {
	case <-drained:
		return c.purgeOnce(setAside)
	case <-timer.C:
		return nil
	}
}

func (c *Client) purgeOnce(setAside bool) error {
	// Ninguna descarga de foto anterior al borrado puede escribir después.
	c.invalidateAvatarSession()
	var firstErr error
	record := func(err error) {
		if err != nil && firstErr == nil {
			firstErr = ErrLocalDelete
		}
	}
	// D4/D10: la cuenta y las copias de restauración se borran primero, aunque
	// falle otro paso. Las carpetas sin-clave/.apartando conservan su regla.
	record(backup.ClearAccount(c.dataDir))
	if setAside {
		record(backup.RemoveAll(c.dataDir))
	}
	record(removeMigrationLeftovers(c.dataDir))
	sessionErr := c.clearSessionData()
	record(sessionErr)
	chatsCleared := true
	if c.chats != nil {
		if err := c.chats.ClearContext(c.ctx); err != nil {
			record(err)
			chatsCleared = false
		}
	}
	record(os.RemoveAll(filepath.Join(c.dataDir, "avatars")))
	if c.media != nil {
		record(c.media.Clear())
	}
	if setAside && sessionErr == nil && chatsCleared {
		record(removeSetAsideFolders(c.dataDir))
	}
	return firstErr
}

// removeMigrationLeftovers borra primero las copias y diarios de la migración,
// sin tocar las bases cifradas activas.
func removeMigrationLeftovers(dir string) error {
	for _, name := range []string{"session.db", "chats.db"} {
		for _, suffix := range []string{".plain", ".encrypting"} {
			base := filepath.Join(dir, name) + suffix
			for _, extra := range []string{"", "-wal", "-shm", "-journal"} {
				if err := os.Remove(base + extra); err != nil && !errors.Is(err, os.ErrNotExist) {
					return err
				}
			}
		}
	}
	return nil
}

// removeSetAsideFolders borra las copias apartadas por «vincular de nuevo»,
// terminadas (sin-clave-*) o interrumpidas (.apartando-*).
func removeSetAsideFolders(dir string) error {
	entries, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	for _, entry := range entries {
		name := entry.Name()
		if !entry.IsDir() || !(strings.HasPrefix(name, "sin-clave-") || strings.HasPrefix(name, ".apartando-")) {
			continue
		}
		if err := os.RemoveAll(filepath.Join(dir, name)); err != nil {
			return err
		}
	}
	return nil
}

// clearSessionData removes account tables while preserving the schema version.
func (c *Client) clearSessionData() error {
	// Con una sola conexión SQLite, el plazo evita esperar indefinidamente.
	ctx, cancel := context.WithTimeout(context.Background(), localDeleteTimeout)
	defer cancel()
	tx, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("PRAGMA defer_foreign_keys = ON"); err != nil {
		return err
	}
	rows, err := tx.Query(`SELECT name FROM sqlite_master WHERE type='table' AND name GLOB 'whatsmeow_*' AND name != 'whatsmeow_version'`)
	if err != nil {
		return err
	}
	var tables []string
	for rows.Next() {
		var name string
		if err = rows.Scan(&name); err != nil {
			rows.Close()
			return err
		}
		tables = append(tables, name)
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return err
	}
	if err = rows.Close(); err != nil {
		return err
	}
	for _, table := range tables {
		quoted := `"` + strings.ReplaceAll(table, `"`, `""`) + `"`
		if _, err = tx.Exec(fmt.Sprintf("DELETE FROM %s", quoted)); err != nil {
			return err
		}
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	// Fuera de la transacción y sin condicionar el cierre: las filas ya están
	// borradas; VACUUM solo elimina restos anteriores a secure_delete.
	vacuumCtx, cancelVacuum := context.WithTimeout(c.ctx, securedb.VacuumLimit)
	_ = securedb.Vacuum(vacuumCtx, c.db)
	cancelVacuum()
	return nil
}
