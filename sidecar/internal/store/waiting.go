package store

import (
	"database/sql"
	"encoding/json"
	"errors"
)

// RemoveWaiting retira un marcador de espera y repara el resumen del chat.
func (s *Store) RemoveWaiting(jid, id string) (Chat, bool, error) {
	return s.resolveWaiting(jid, id, false)
}

// ResolveDeletedWaiting retira de la interfaz una espera que llegó borrada.
func (s *Store) ResolveDeletedWaiting(jid, id string) (Chat, bool, error) {
	return s.resolveWaiting(jid, id, true)
}

func (s *Store) resolveWaiting(jid, id string, deleted bool) (Chat, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return Chat{}, false, err
	}
	defer tx.Rollback()
	var raw []byte
	err = tx.QueryRow(`SELECT data FROM messages WHERE chat_jid=? AND id=?`, jid, id).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return Chat{}, false, nil
	}
	if err != nil {
		return Chat{}, false, err
	}
	var m Message
	if err = unmarshalStoredMessage(raw, &m); err != nil {
		return Chat{}, false, err
	}
	if (!deleted && m.Kind != "waiting") || (deleted && m.Kind != "deleted") {
		return Chat{}, false, nil
	}
	if _, err = tx.Exec(`DELETE FROM pending_receipts WHERE chat_jid=? AND id=?`, jid, id); err != nil {
		return Chat{}, false, err
	}
	if !deleted {
		if _, err = tx.Exec(`DELETE FROM messages WHERE chat_jid=? AND id=?`, jid, id); err != nil {
			return Chat{}, false, err
		}
	}
	if err = tx.QueryRow(`SELECT data FROM chats WHERE jid=?`, jid).Scan(&raw); err != nil {
		return Chat{}, false, err
	}
	var c Chat
	if err = json.Unmarshal(raw, &c); err != nil {
		return Chat{}, false, err
	}
	var current string
	_ = tx.QueryRow(`SELECT id FROM last_message WHERE jid=?`, jid).Scan(&current)
	if c.Last != nil {
		c.Last.ID = current
	}
	cursor, err := readCursorFrom(tx, jid)
	if err != nil {
		return Chat{}, false, err
	}
	if !m.FromMe && !cursor.reads(m.Timestamp, m.ID) && c.Unread > 0 {
		c.Unread--
	}
	if current == id {
		err = tx.QueryRow(`SELECT data FROM messages WHERE chat_jid=? AND COALESCE(json_extract(data,'$.kind'),'') NOT IN ('system','deleted') ORDER BY timestamp DESC,id DESC LIMIT 1`, jid).Scan(&raw)
		if errors.Is(err, sql.ErrNoRows) {
			c.Last = nil
		} else if err != nil {
			return Chat{}, false, err
		} else {
			var last Message
			if err = unmarshalStoredMessage(raw, &last); err != nil {
				return Chat{}, false, err
			}
			c.Last = &Last{ID: last.ID, Timestamp: last.Timestamp, FromMe: last.FromMe, Preview: PreviewMessage(last), Status: last.Status}
			ApplyLastMetadata(c.Last, last, c.Kind == "group")
		}
		if c.Last == nil {
			_, err = tx.Exec(`DELETE FROM last_message WHERE jid=?`, jid)
		} else {
			_, err = tx.Exec(`UPDATE last_message SET id=? WHERE jid=?`, c.Last.ID, jid)
		}
		if err != nil {
			return Chat{}, false, err
		}
	}
	raw, err = json.Marshal(c)
	if err != nil {
		return Chat{}, false, err
	}
	if _, err = tx.Exec(`UPDATE chats SET data=? WHERE jid=?`, raw, jid); err != nil {
		return Chat{}, false, err
	}
	if err = tx.Commit(); err != nil {
		return Chat{}, false, err
	}
	return c, true, nil
}
