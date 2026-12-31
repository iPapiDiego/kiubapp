package store

import (
	"database/sql"
	"encoding/json"
	"errors"
)

func capMergedUnreadTx(tx *sql.Tx, jid string) error {
	cursor, err := readCursorFrom(tx, jid)
	if err != nil {
		return err
	}
	if !cursor.Valid {
		return nil
	}
	var raw []byte
	err = tx.QueryRow(`SELECT data FROM chats WHERE jid=?`, jid).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	var c Chat
	if err = json.Unmarshal(raw, &c); err != nil {
		return err
	}
	n, err := countUnreadAfterCursor(tx, jid, cursor, 0, false)
	if err != nil {
		return err
	}
	if n >= c.Unread {
		return nil
	}
	c.Unread = n
	raw, err = json.Marshal(c)
	if err != nil {
		return err
	}
	_, err = tx.Exec(`UPDATE chats SET data=? WHERE jid=?`, raw, jid)
	return err
}

// sameReadCursor compara marcas sin depender del orden de sus identificadores.
func sameReadCursor(a, b ReadCursor) bool {
	if a.Valid != b.Valid {
		return false
	}
	if !a.Valid {
		return true
	}
	if a.Timestamp != b.Timestamp || a.Whole != b.Whole {
		return false
	}
	if a.Whole {
		return true
	}
	if len(a.IDs) != len(b.IDs) {
		return false
	}
	for id := range a.IDs {
		if !b.IDs[id] {
			return false
		}
	}
	return true
}
