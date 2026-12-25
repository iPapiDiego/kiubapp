package store

// RenameSymbolCalls pone name a las llamadas guardadas con un nombre sin letras,
// cifras ni emojis («.», «~»). Los demás nombres quedan como estaban.
func (s *Store) RenameSymbolCalls(chat, name string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT id,json_extract(CAST(data AS TEXT),'$.name') FROM calls WHERE chat_jid=?`, chat)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id, old string
		if err = rows.Scan(&id, &old); err != nil {
			break
		}
		if old != name && PublicName(old) == "" {
			ids = append(ids, id)
		}
	}
	rows.Close()
	if err == nil {
		err = rows.Err()
	}
	for _, id := range ids {
		if err != nil {
			break
		}
		_, err = s.db.Exec(`UPDATE calls SET data=json_set(CAST(data AS TEXT),'$.name',?) WHERE id=?`, name, id)
	}
	return err
}
