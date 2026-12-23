package store

// ChatCounts devuelve cuántas fotos y videos, y cuántos destacados, guarda un chat.
func (s *Store) ChatCounts(chat string) (media, starred int, err error) {
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	err = s.readDB.QueryRow(`SELECT
COALESCE(SUM(COALESCE(json_extract(data,'$.kind'),'') IN ('image','video')),0),
COALESCE(SUM(COALESCE(json_extract(data,'$.starred'),0)=1),0)
FROM messages WHERE chat_jid=?`, chat).Scan(&media, &starred)
	return media, starred, err
}
