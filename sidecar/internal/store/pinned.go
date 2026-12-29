package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// PinnedMessage es el mensaje fijado visible en la conversación.
type PinnedMessage struct {
	ID      string `json:"id"`
	Preview string `json:"preview"`
}

const pinnedSchema = `CREATE TABLE IF NOT EXISTS pinned_messages(chat_jid TEXT PRIMARY KEY, message_id TEXT NOT NULL, expires_at INTEGER NOT NULL DEFAULT 0)`

// migratePinned crea la tabla de mensajes fijados y avanza la versión del esquema.
func (s *Store) migratePinned() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var version int
	if err = tx.QueryRow(`PRAGMA user_version`).Scan(&version); err != nil {
		return err
	}
	if _, err = tx.Exec(pinnedSchema); err != nil {
		return err
	}
	if version < 5 {
		if _, err = tx.Exec(`PRAGMA user_version = 5`); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func pinnedFrom(db *sql.DB, chat string, now time.Time) (*PinnedMessage, error) {
	var id string
	var expires int64
	err := db.QueryRow(`SELECT message_id,expires_at FROM pinned_messages WHERE chat_jid=COALESCE((SELECT pn FROM chat_aliases WHERE lid=?),?)`, chat, chat).Scan(&id, &expires)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if expires > 0 && expires <= now.Unix() {
		return nil, nil
	}
	var data []byte
	err = db.QueryRow(`SELECT data FROM messages WHERE chat_jid=COALESCE((SELECT pn FROM chat_aliases WHERE lid=?),?) AND id=?`, chat, chat, id).Scan(&data)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var m Message
	if err = json.Unmarshal(data, &m); err != nil || m.Kind == "deleted" {
		return nil, nil
	}
	m.Clamp()
	return &PinnedMessage{ID: id, Preview: PreviewMessage(m)}, nil
}

// Pinned devuelve el mensaje fijado vigente del chat.
func (s *Store) Pinned(chat string, now time.Time) (*PinnedMessage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return pinnedFrom(s.db, chat, now)
}

// SetPinned fija un mensaje existente y no borrado; expiresAt en 0 no caduca.
func (s *Store) SetPinned(chat, id string, expiresAt int64, now time.Time) (*PinnedMessage, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if id == "" {
		return nil, false, nil
	}
	m, err := s.getMessage(chat, id)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, false, nil
		}
		return nil, false, err
	}
	if m.Kind == "deleted" || m.Kind == "system" || m.Kind == "waiting" {
		return nil, false, nil
	}
	var prevID string
	var prevExpires int64
	changed := true
	err = s.db.QueryRow(`SELECT message_id,expires_at FROM pinned_messages WHERE chat_jid=?`, chat).Scan(&prevID, &prevExpires)
	if err == nil {
		if prevID == id && prevExpires == expiresAt && (prevExpires == 0 || prevExpires > now.Unix()) {
			changed = false
		}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return nil, false, err
	}
	if _, err = s.db.Exec(`INSERT INTO pinned_messages(chat_jid,message_id,expires_at) VALUES(?,?,?) ON CONFLICT(chat_jid) DO UPDATE SET message_id=excluded.message_id, expires_at=excluded.expires_at`, chat, id, expiresAt); err != nil {
		return nil, false, err
	}
	return &PinnedMessage{ID: id, Preview: PreviewMessage(m)}, changed, nil
}

// Unpin quita el fijado si coincide con el mensaje indicado.
func (s *Store) Unpin(chat, id string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(`DELETE FROM pinned_messages WHERE chat_jid=? AND message_id=?`, chat, id)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return false, err
	}
	return n > 0, nil
}
