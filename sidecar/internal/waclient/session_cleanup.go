package waclient

import (
	"fmt"
	"strings"
)

// clearSessionData removes account tables while preserving the schema version.
func (c *Client) clearSessionData() error {
	tx, err := c.db.Begin()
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
	return tx.Commit()
}
