package store

import (
	"database/sql"
	"errors"
)

// PendingReceipts devuelve los ids de esperas que la persona vio y aún no tienen recibo.
func (s *Store) PendingReceipts(jid string) ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return pendingReceiptsFrom(s.db, jid)
}

func pendingReceiptsFrom(q cursorQueryer, jid string) ([]string, error) {
	rows, err := q.Query(`SELECT p.id FROM pending_receipts p WHERE p.chat_jid=?
ORDER BY COALESCE((SELECT m.timestamp FROM messages m WHERE m.chat_jid=p.chat_jid AND m.id=p.id),0) DESC, p.id DESC`, jid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// HasPendingReceipt indica si un id está apuntado como espera vista sin recibo.
func (s *Store) HasPendingReceipt(jid, id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	ok, err := hasPendingReceipt(s.db, jid, id)
	return err == nil && ok
}

// RecordPendingReceipts apunta las esperas vistas para enviar su recibo cuando llegue el real.
func (s *Store) RecordPendingReceipts(jid string, ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, id := range ids {
		if id == "" {
			continue
		}
		if _, err = tx.Exec(`INSERT OR IGNORE INTO pending_receipts(chat_jid,id) VALUES(?,?)`, jid, id); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// DeletePendingReceipts quita recibos pendientes ya enviados o cubiertos por otra lectura.
func (s *Store) DeletePendingReceipts(jid string, ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, id := range ids {
		if id == "" {
			continue
		}
		if _, err = tx.Exec(`DELETE FROM pending_receipts WHERE chat_jid=? AND id=?`, jid, id); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func hasPendingReceipt(q cursorQueryer, jid, id string) (bool, error) {
	var one int
	err := q.QueryRow(`SELECT 1 FROM pending_receipts WHERE chat_jid=? AND id=?`, jid, id).Scan(&one)
	if err == nil {
		return true, nil
	}
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return false, err
}
