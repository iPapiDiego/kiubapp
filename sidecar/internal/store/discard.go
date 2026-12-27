package store

import (
	"database/sql"
	"errors"
)

// DeleteFailed borra la fila de un envío propio en estado failed, identificada
// por chat y client_id. Devuelve el id borrado; removed es false si no hay ninguna.
func (s *Store) DeleteFailed(chat, clientID string) (id string, removed bool, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return "", false, err
	}
	defer tx.Rollback()
	err = tx.QueryRow(`SELECT id FROM messages WHERE chat_jid=? AND client_id=? AND json_extract(data,'$.from_me')=1 AND json_extract(data,'$.status')='failed'`, chat, clientID).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	for _, q := range []string{
		`DELETE FROM messages WHERE chat_jid=? AND id=?`,
		`DELETE FROM media_sources WHERE chat_jid=? AND id=?`,
		`DELETE FROM reactions WHERE chat_jid=? AND message_id=?`,
		`DELETE FROM pinned_messages WHERE chat_jid=? AND message_id=?`,
		`DELETE FROM poll_votes WHERE chat_jid=? AND message_id=?`,
	} {
		if _, err = tx.Exec(q, chat, id); err != nil {
			return "", false, err
		}
	}
	return id, true, tx.Commit()
}
