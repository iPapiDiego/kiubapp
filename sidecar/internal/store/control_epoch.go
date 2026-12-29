package store

import (
	"database/sql"
	"errors"
)

func controlEpochTx(tx *sql.Tx, jid string) (int64, int64, error) {
	var session, chat int64
	if err := tx.QueryRow(`SELECT epoch FROM control_session WHERE id=1`).Scan(&session); err != nil {
		return 0, 0, err
	}
	err := tx.QueryRow(`SELECT epoch FROM control_epochs WHERE chat_jid=?`, jid).Scan(&chat)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return session, chat, err
}

func bumpControlEpochTx(tx *sql.Tx, jid string) error {
	_, err := tx.Exec(`INSERT INTO control_epochs(chat_jid,epoch) VALUES(?,1) ON CONFLICT(chat_jid) DO UPDATE SET epoch=epoch+1`, jid)
	return err
}

// ControlEpoch invalida verificaciones anteriores a borrar el chat o la sesión.
func (s *Store) ControlEpoch(jid string) (int64, int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return 0, 0, err
	}
	defer tx.Rollback()
	session, chat, err := controlEpochTx(tx, jid)
	if err != nil {
		return 0, 0, err
	}
	if err = tx.Commit(); err != nil {
		return 0, 0, err
	}
	return session, chat, nil
}
