package store

import (
	"time"
)

// RememberEarlyReads guarda recibos propios cuyos mensajes aún no llegaron.
func (s *Store) RememberEarlyReads(jid string, ids []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := time.Now().Unix()
	if _, err = tx.Exec(`DELETE FROM early_reads WHERE received_at<?`, now-30*24*3600); err != nil {
		return err
	}
	for _, id := range ids {
		if id == "" || len(id) > 256 {
			continue
		}
		if _, err = tx.Exec(`INSERT OR IGNORE INTO early_reads(chat_jid,id,received_at) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM messages WHERE chat_jid=? AND id=?)`, jid, id, now, jid, id); err != nil {
			return err
		}
	}
	if _, err = tx.Exec(`DELETE FROM early_reads WHERE rowid IN (SELECT rowid FROM early_reads ORDER BY received_at DESC,rowid DESC LIMIT -1 OFFSET 10000)`); err != nil {
		return err
	}
	return tx.Commit()
}

// ResolveEarlyReads aplica recibos adelantados cuando sus mensajes ya existen.
func (s *Store) ResolveEarlyReads(jid string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	var pending bool
	if err := s.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM early_reads WHERE chat_jid=?)`, jid).Scan(&pending); err != nil || !pending {
		return err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(`DELETE FROM early_reads WHERE chat_jid=? AND received_at<?`, jid, time.Now().Unix()-30*24*3600); err != nil {
		return err
	}
	rows, err := tx.Query(`SELECT m.timestamp,m.id FROM early_reads p JOIN messages m ON m.chat_jid=p.chat_jid AND m.id=p.id WHERE p.chat_jid=? AND `+unreadPredicate, jid)
	if err != nil {
		return err
	}
	next := ReadCursor{}
	for rows.Next() {
		var at int64
		var id string
		if err = rows.Scan(&at, &id); err != nil {
			rows.Close()
			return err
		}
		next = mergeReadCursor(next, ReadCursor{Valid: true, Timestamp: at, IDs: map[string]bool{id: true}})
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	if next.Valid {
		prev, e := readCursorFrom(tx, jid)
		if e != nil {
			return e
		}
		if !prev.Valid || next.Timestamp >= prev.Timestamp {
			if err = writeCursorTx(tx, jid, mergeReadCursor(prev, next)); err != nil {
				return err
			}
			if err = capMergedUnreadTx(tx, jid); err != nil {
				return err
			}
		}
	}
	_, err = tx.Exec(`DELETE FROM early_reads WHERE chat_jid=? AND EXISTS (SELECT 1 FROM messages m WHERE m.chat_jid=early_reads.chat_jid AND m.id=early_reads.id)`, jid)
	if err != nil {
		return err
	}
	return tx.Commit()
}

// DiagnosticReadCursor devuelve la hora de la marca sin exponer identificadores.
func (s *Store) DiagnosticReadCursor(jid string) (int64, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cursor, err := readCursorFrom(s.db, jid)
	return cursor.Timestamp, err == nil && cursor.Valid
}
