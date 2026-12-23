package waclient

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// purgeLocalData borra la cuenta. Si quedan operaciones canceladas sin terminar,
// las espera un plazo y borra otra vez lo que hayan escrito.
func (c *Client) purgeLocalData() error {
	drained := c.operations.idle()
	straggling := false
	select {
	case <-drained:
	default:
		straggling = true
	}
	if err := c.purgeOnce(); err != nil || !straggling {
		return err
	}
	timer := time.NewTimer(logoutDrainTimeout)
	defer timer.Stop()
	select {
	case <-drained:
		return c.purgeOnce()
	case <-timer.C:
		return nil
	}
}

func (c *Client) purgeOnce() error {
	if err := c.clearSessionData(); err != nil {
		return ErrLocalDelete
	}
	if c.chats != nil {
		if err := c.chats.Clear(); err != nil {
			return ErrLocalDelete
		}
	}
	if err := os.RemoveAll(filepath.Join(c.dataDir, "avatars")); err != nil {
		return ErrLocalDelete
	}
	if c.media != nil {
		if err := c.media.Clear(); err != nil {
			return ErrLocalDelete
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
	_, _ = c.db.ExecContext(ctx, "VACUUM")
	return nil
}
