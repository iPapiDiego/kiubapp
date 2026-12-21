package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"go.mau.fi/whatsmeow/types"
)

// MergeChat fusiona un LID en su PN atómicamente y conserva los mensajes más recientes.
func (s *Store) MergeChat(lid, pn string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	source, err := s.get(lid)
	if errors.Is(err, sql.ErrNoRows) {
		_, err = s.db.Exec(`INSERT INTO chat_aliases(lid,pn) VALUES(?,?) ON CONFLICT(lid) DO UPDATE SET pn=excluded.pn WHERE pn!=excluded.pn`, lid, pn)
		return false, err
	}
	if err != nil {
		return false, err
	}
	target, err := s.get(pn)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return false, err
	}
	if errors.Is(err, sql.ErrNoRows) {
		target = source
		target.JID = pn
	} else {
		sourceName := CleanName(source.Name)
		target.Name = CleanName(target.Name)
		if target.Name == "" || target.Name == target.JID || IsFallbackName(target.Name) {
			target.Name = sourceName
		}
		if stamp(source) > stamp(target) {
			target.Last = source.Last
		}
		if source.Unread > target.Unread {
			target.Unread = source.Unread
		}
		if source.LocalActivity > target.LocalActivity {
			target.LocalActivity = source.LocalActivity
		}
		target.Pinned = target.Pinned || source.Pinned
		target.Archived = target.Archived || source.Archived
		target.Muted = target.Muted || source.Muted
		target.Favorite = target.Favorite || source.Favorite
	}
	target.Name = CleanName(target.Name)
	if target.Name == "" || target.Name == lid || target.Name == pn || IsFallbackName(target.Name) {
		if parsed, e := types.ParseJID(pn); e == nil {
			target.Name = FallbackName(parsed)
		}
	}
	if target.Name == "" {
		target.Name = "Contacto sin nombre"
	}
	b, err := json.Marshal(target)
	if err != nil {
		return false, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(`INSERT INTO chat_aliases(lid,pn) VALUES(?,?) ON CONFLICT(lid) DO UPDATE SET pn=excluded.pn`, lid, pn); err != nil {
		return false, err
	}
	_, err = tx.Exec(`INSERT INTO chats(jid,data) VALUES(?,?) ON CONFLICT(jid) DO UPDATE SET data=excluded.data`, pn, b)
	if err != nil {
		return false, err
	}
	if target.Last != nil {
		_, err = tx.Exec(`INSERT INTO last_message(jid,id) VALUES(?,?) ON CONFLICT(jid) DO UPDATE SET id=excluded.id`, pn, target.Last.ID)
		if err != nil {
			return false, err
		}
	}
	_, err = tx.Exec(`UPDATE OR IGNORE messages SET chat_jid=?,data=json_set(CAST(data AS TEXT),'$.chat_jid',?) WHERE chat_jid=?`, pn, pn, lid)
	if err != nil {
		return false, err
	}
	if _, err = tx.Exec(`UPDATE OR IGNORE media_sources SET chat_jid=? WHERE chat_jid=?`, pn, lid); err != nil {
		return false, err
	}
	if _, err = tx.Exec(`DELETE FROM media_sources WHERE chat_jid=?`, lid); err != nil {
		return false, err
	}
	if _, err = tx.Exec(`UPDATE OR IGNORE reactions SET chat_jid=? WHERE chat_jid=?`, pn, lid); err != nil {
		return false, err
	}
	if _, err = tx.Exec(`DELETE FROM reactions WHERE chat_jid=?`, lid); err != nil {
		return false, err
	}
	if _, err = tx.Exec(`UPDATE OR IGNORE pinned_messages SET chat_jid=? WHERE chat_jid=?`, pn, lid); err != nil {
		return false, err
	}
	if _, err = tx.Exec(`DELETE FROM pinned_messages WHERE chat_jid=?`, lid); err != nil {
		return false, err
	}
	if _, err = tx.Exec(`DELETE FROM messages WHERE chat_jid=?`, lid); err != nil {
		return false, err
	}
	if _, err = tx.Exec(`DELETE FROM messages WHERE chat_jid=? AND id IN (SELECT id FROM messages WHERE chat_jid=? ORDER BY timestamp DESC,id DESC LIMIT -1 OFFSET 2000)`, pn, pn); err != nil {
		return false, err
	}
	if _, err = tx.Exec(`DELETE FROM chats WHERE jid=?`, lid); err != nil {
		return false, err
	}
	return true, tx.Commit()
}

// LIDChats devuelve identificadores pendientes de una posible fusión.
func (s *Store) LIDChats() ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT jid FROM chats WHERE jid LIKE '%@lid'`)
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
