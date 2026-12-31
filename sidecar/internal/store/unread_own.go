package store

import (
	"database/sql"
	"errors"
)

// UnreadAfterOwnMessage cuenta entrantes posteriores al último mensaje propio guardado.
func (s *Store) UnreadAfterOwnMessage(jid string) (int, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var at int64
	err := s.db.QueryRow(`SELECT timestamp FROM messages WHERE chat_jid=? AND COALESCE(json_extract(data,'$.from_me'),0)=1 AND COALESCE(json_extract(data,'$.kind'),'') NOT IN ('deleted','system','waiting') ORDER BY timestamp DESC LIMIT 1`, jid).Scan(&at)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, false, nil
	}
	if err != nil {
		return 0, false, err
	}
	n, err := countUnreadAfterCursor(s.db, jid, ReadCursor{Valid: true, Timestamp: at, Whole: true}, 0, false)
	return n, true, err
}
