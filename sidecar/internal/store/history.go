package store

import (
	"database/sql"
	"encoding/json"
	"errors"
)

// HistoryState solo se marca completo al recibir la señal final de FULL.
func (s *Store) HistoryState() string {
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	var v string
	if s.readDB.QueryRow(`SELECT value FROM app_metadata WHERE key='history'`).Scan(&v) != nil {
		return "missing"
	}
	if v != "complete" && v != "partial" {
		return "missing"
	}
	return v
}
func (s *Store) SetHistoryState(value string) error {
	if value != "partial" && value != "complete" {
		return errors.New("invalid history state")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`INSERT INTO app_metadata(key,value) VALUES('history',?) ON CONFLICT(key) DO UPDATE SET value=CASE WHEN app_metadata.value='complete' THEN 'complete' ELSE excluded.value END`, value)
	return err
}

// HistoryAnchors devuelve un mensaje antiguo por chat, sin inventar anclas.
func (s *Store) HistoryAnchors(limit int) ([]Message, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT data FROM messages m WHERE timestamp=(SELECT MIN(timestamp) FROM messages WHERE chat_jid=m.chat_jid) ORDER BY timestamp DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Message{}
	seen := map[string]bool{}
	for rows.Next() {
		var b []byte
		var m Message
		if err = rows.Scan(&b); err != nil {
			return nil, err
		}
		if err = json.Unmarshal(b, &m); err != nil {
			return nil, err
		}
		if !seen[m.ChatJID] && m.ID != "" && m.Timestamp > 0 {
			seen[m.ChatJID] = true
			out = append(out, m)
		}
	}
	return out, rows.Err()
}

var _ = sql.ErrNoRows
