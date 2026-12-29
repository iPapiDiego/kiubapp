package store

import "errors"

// React conserva una reacción por autor y devuelve el agregado actualizado.
func (s *Store) React(chat, id, actor, emoji string, fromMe bool) ([]Reaction, error) {
	if len(emoji) > MaxEmojiBytes {
		return nil, errors.New("invalid reaction")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	m, err := s.getMessage(chat, id)
	if err != nil {
		return nil, err
	}
	if m.Kind == "system" || m.Kind == "waiting" {
		return nil, errors.New("acción no permitida")
	}
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if emoji == "" {
		_, err = tx.Exec(`DELETE FROM reactions WHERE chat_jid=? AND message_id=? AND actor=?`, chat, id, actor)
	} else {
		_, err = tx.Exec(`INSERT INTO reactions(chat_jid,message_id,actor,emoji,from_me) VALUES(?,?,?,?,?) ON CONFLICT(chat_jid,message_id,actor) DO UPDATE SET emoji=excluded.emoji,from_me=excluded.from_me`, chat, id, actor, emoji, fromMe)
	}
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(`SELECT emoji,COUNT(*),MAX(from_me) FROM reactions WHERE chat_jid=? AND message_id=? GROUP BY emoji ORDER BY emoji`, chat, id)
	if err != nil {
		return nil, err
	}
	result := []Reaction{}
	for rows.Next() {
		var r Reaction
		if err = rows.Scan(&r.Emoji, &r.Count, &r.FromMe); err != nil {
			rows.Close()
			return nil, err
		}
		result = append(result, r)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	result = clampReactions(result)
	m.Reactions = result
	b, err := marshalStoredMessage(m)
	if err != nil {
		return nil, err
	}
	if _, err = tx.Exec(`UPDATE messages SET data=? WHERE chat_jid=? AND id=?`, b, chat, id); err != nil {
		return nil, err
	}
	return result, tx.Commit()
}
