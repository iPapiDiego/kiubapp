package store

import (
	"database/sql"
	"encoding/json"
	"errors"
)

// pruneMergedClearTx aplica la marca más reciente a ambos lados de una fusión.
func pruneMergedClearTx(tx *sql.Tx, jid string) ([]string, error) {
	var before int64
	err := tx.QueryRow(`SELECT before_ts FROM cleared_chats WHERE chat_jid=?`, jid).Scan(&before)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(`SELECT id FROM messages WHERE chat_jid=? AND timestamp<=? AND COALESCE(json_extract(data,'$.starred'),0)=0`, jid, before)
	if err != nil {
		return nil, err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()
	for _, q := range []string{
		`DELETE FROM media_sources WHERE chat_jid=? AND id IN (SELECT id FROM messages WHERE chat_jid=? AND timestamp<=? AND COALESCE(json_extract(data,'$.starred'),0)=0)`,
		`DELETE FROM reactions WHERE chat_jid=? AND message_id IN (SELECT id FROM messages WHERE chat_jid=? AND timestamp<=? AND COALESCE(json_extract(data,'$.starred'),0)=0)`,
		`DELETE FROM poll_votes WHERE chat_jid=? AND message_id IN (SELECT id FROM messages WHERE chat_jid=? AND timestamp<=? AND COALESCE(json_extract(data,'$.starred'),0)=0)`,
		`DELETE FROM edit_versions WHERE chat_jid=? AND message_id IN (SELECT id FROM messages WHERE chat_jid=? AND timestamp<=? AND COALESCE(json_extract(data,'$.starred'),0)=0)`,
		`DELETE FROM pinned_messages WHERE chat_jid=? AND message_id IN (SELECT id FROM messages WHERE chat_jid=? AND timestamp<=?)`,
	} {
		if _, err = tx.Exec(q, jid, jid, before); err != nil {
			return nil, err
		}
	}
	if _, err = tx.Exec(`DELETE FROM messages WHERE chat_jid=? AND timestamp<=? AND COALESCE(json_extract(data,'$.starred'),0)=0`, jid, before); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(`DELETE FROM pending_controls WHERE chat_jid=? AND event_time/1000<=?`, jid, before); err != nil {
		return nil, err
	}
	var raw []byte
	err = tx.QueryRow(`SELECT data FROM chats WHERE jid=?`, jid).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return ids, nil
	}
	if err != nil {
		return nil, err
	}
	var c Chat
	if err = json.Unmarshal(raw, &c); err != nil {
		return nil, err
	}
	if c.Last != nil {
		err = tx.QueryRow(`SELECT id FROM last_message WHERE jid=?`, jid).Scan(&c.Last.ID)
		if errors.Is(err, sql.ErrNoRows) {
			c.Last = nil
		} else if err != nil {
			return nil, err
		}
	}
	if c.Last != nil && c.Last.Timestamp <= before {
		var m Message
		err = tx.QueryRow(`SELECT data FROM messages WHERE chat_jid=? AND timestamp>? AND COALESCE(json_extract(data,'$.kind'),'')!='system' ORDER BY timestamp DESC,id DESC LIMIT 1`, jid, before).Scan(&raw)
		if errors.Is(err, sql.ErrNoRows) {
			c.Last = nil
		} else if err != nil {
			return nil, err
		} else {
			if err = unmarshalStoredMessage(raw, &m); err != nil {
				return nil, err
			}
			c.Last = &Last{ID: m.ID, Timestamp: m.Timestamp, FromMe: m.FromMe, Preview: PreviewMessage(m), Status: m.Status}
			ApplyLastMetadata(c.Last, m, c.Kind == "group")
		}
	}
	cursor, err := readCursorFrom(tx, jid)
	if err != nil {
		return nil, err
	}
	unread, err := countUnreadAfterCursor(tx, jid, cursor, before, true)
	if err != nil {
		return nil, err
	}
	if unread < c.Unread {
		c.Unread = unread
	}
	c.Call = nil
	raw, err = json.Marshal(c)
	if err != nil {
		return nil, err
	}
	if _, err = tx.Exec(`UPDATE chats SET data=? WHERE jid=?`, raw, jid); err != nil {
		return nil, err
	}
	if c.Last == nil {
		_, err = tx.Exec(`DELETE FROM last_message WHERE jid=?`, jid)
	} else {
		_, err = tx.Exec(`INSERT INTO last_message(jid,id) VALUES(?,?) ON CONFLICT(jid) DO UPDATE SET id=excluded.id`, jid, c.Last.ID)
	}
	if err != nil {
		return nil, err
	}
	return ids, nil
}
