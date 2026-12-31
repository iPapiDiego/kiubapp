package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// ClearChat elimina los mensajes anteriores sin borrar los destacados.
func (s *Store) ClearChat(jid string, before int64) (Chat, []string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return Chat{}, nil, err
	}
	defer tx.Rollback()
	if err = bumpControlEpochTx(tx, jid); err != nil {
		return Chat{}, nil, err
	}
	if _, err = tx.Exec(`INSERT INTO cleared_chats(chat_jid,before_ts) VALUES(?,?) ON CONFLICT(chat_jid) DO UPDATE SET before_ts=MAX(before_ts,excluded.before_ts)`, jid, before); err != nil {
		return Chat{}, nil, err
	}
	if err = tx.QueryRow(`SELECT before_ts FROM cleared_chats WHERE chat_jid=?`, jid).Scan(&before); err != nil {
		return Chat{}, nil, err
	}
	cursor, err := readCursorFrom(tx, jid)
	if err != nil {
		return Chat{}, nil, err
	}
	if !cursor.Valid || before > cursor.Timestamp {
		cursor = ReadCursor{Valid: true, Timestamp: before, Whole: true}
		if err = writeCursorTx(tx, jid, cursor); err != nil {
			return Chat{}, nil, err
		}
	} else if before == cursor.Timestamp && !cursor.Whole {
		cursor.Whole = true
		cursor.IDs = map[string]bool{}
		if err = writeCursorTx(tx, jid, cursor); err != nil {
			return Chat{}, nil, err
		}
	}
	rows, err := tx.Query(`SELECT id FROM messages WHERE chat_jid=? AND timestamp<=? AND COALESCE(json_extract(data,'$.starred'),0)=0`, jid, before)
	if err != nil {
		return Chat{}, nil, err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return Chat{}, nil, err
		}
		ids = append(ids, id)
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return Chat{}, nil, err
	}
	rows.Close()
	// Sin hora del mensaje pendiente no se puede distinguir qué recibo sobreviviría al vaciado.
	if _, err = tx.Exec(`DELETE FROM early_reads WHERE chat_jid=?`, jid); err != nil {
		return Chat{}, nil, err
	}
	// Las tablas auxiliares se limpian por conjunto antes de borrar los mensajes.
	for _, q := range []string{
		`DELETE FROM pending_receipts WHERE chat_jid=? AND id IN (SELECT id FROM messages WHERE chat_jid=? AND timestamp<=?)`,
		`DELETE FROM media_sources WHERE chat_jid=? AND id IN (SELECT id FROM messages WHERE chat_jid=? AND timestamp<=? AND COALESCE(json_extract(data,'$.starred'),0)=0)`,
		`DELETE FROM reactions WHERE chat_jid=? AND message_id IN (SELECT id FROM messages WHERE chat_jid=? AND timestamp<=? AND COALESCE(json_extract(data,'$.starred'),0)=0)`,
		`DELETE FROM poll_votes WHERE chat_jid=? AND message_id IN (SELECT id FROM messages WHERE chat_jid=? AND timestamp<=? AND COALESCE(json_extract(data,'$.starred'),0)=0)`,
		`DELETE FROM edit_versions WHERE chat_jid=? AND message_id IN (SELECT id FROM messages WHERE chat_jid=? AND timestamp<=? AND COALESCE(json_extract(data,'$.starred'),0)=0)`,
		`DELETE FROM pinned_messages WHERE chat_jid=? AND message_id IN (SELECT id FROM messages WHERE chat_jid=? AND timestamp<=?)`,
	} {
		if _, err = tx.Exec(q, jid, jid, before); err != nil {
			return Chat{}, nil, err
		}
	}
	if _, err = tx.Exec(`DELETE FROM messages WHERE chat_jid=? AND timestamp<=? AND COALESCE(json_extract(data,'$.starred'),0)=0`, jid, before); err != nil {
		return Chat{}, nil, err
	}
	if _, err = tx.Exec(`DELETE FROM pending_controls WHERE chat_jid=? AND event_time/1000<=?`, jid, before); err != nil {
		return Chat{}, nil, err
	}
	var data []byte
	var chat Chat
	if err = tx.QueryRow(`SELECT data FROM chats WHERE jid=?`, jid).Scan(&data); errors.Is(err, sql.ErrNoRows) {
		if err = tx.Commit(); err != nil {
			return Chat{}, nil, err
		}
		return Chat{}, ids, nil
	} else if err != nil {
		return Chat{}, nil, err
	}
	if err = json.Unmarshal(data, &chat); err != nil {
		return Chat{}, nil, err
	}
	var msg Message
	err = tx.QueryRow(`SELECT data FROM messages WHERE chat_jid=? AND timestamp>? AND COALESCE(json_extract(data,'$.kind'),'')!='system' ORDER BY timestamp DESC,id DESC LIMIT 1`, jid, before).Scan(&data)
	if err == nil {
		if err = unmarshalStoredMessage(data, &msg); err != nil {
			return Chat{}, nil, err
		}
		last := &Last{ID: msg.ID, Timestamp: msg.Timestamp, FromMe: msg.FromMe, Preview: PreviewMessage(msg), Status: msg.Status}
		ApplyLastMetadata(last, msg, chat.Kind == "group")
		chat.Last = last
	} else if errors.Is(err, sql.ErrNoRows) {
		chat.Last = nil
	} else {
		return Chat{}, nil, err
	}
	unread, err := countUnreadAfterCursor(tx, jid, cursor, before, true)
	if err != nil {
		return Chat{}, nil, err
	}
	if unread < chat.Unread {
		chat.Unread = unread
	}
	chat.LocalActivity = time.Now().Unix()
	chat.Call = nil
	data, err = json.Marshal(chat)
	if err != nil {
		return Chat{}, nil, err
	}
	if _, err = tx.Exec(`UPDATE chats SET data=? WHERE jid=?`, data, jid); err != nil {
		return Chat{}, nil, err
	}
	if chat.Last == nil {
		_, err = tx.Exec(`DELETE FROM last_message WHERE jid=?`, jid)
	} else {
		_, err = tx.Exec(`INSERT INTO last_message(jid,id) VALUES(?,?) ON CONFLICT(jid) DO UPDATE SET id=excluded.id`, jid, chat.Last.ID)
	}
	if err != nil {
		return Chat{}, nil, err
	}
	if err = tx.Commit(); err != nil {
		return Chat{}, nil, err
	}
	return chat, ids, nil
}

// ClearedBefore consulta la marca persistente de vaciado.
func (s *Store) ClearedBefore(jid string) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var before int64
	err := s.db.QueryRow(`SELECT before_ts FROM cleared_chats WHERE chat_jid=?`, jid).Scan(&before)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	return before, err
}

// IncomingAfterClear limita el recuento a mensajes conservados tras el vaciado.
func (s *Store) IncomingAfterClear(jid string, before int64) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cursor, err := readCursorFrom(s.db, jid)
	if err != nil {
		return 0, err
	}
	return countUnreadAfterCursor(s.db, jid, cursor, before, true)
}
