package store

import (
	"time"

	"go.mau.fi/whatsmeow/types"
)

// UnreadTotal suma los mensajes sin leer de chats no silenciados ni archivados.
// Los canales no cuentan en el total del Dock y la bandeja; comunidades y grupos sí.
func (s *Store) UnreadTotal() (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var total int
	err := s.db.QueryRow(`SELECT COALESCE(SUM(COALESCE(json_extract(data,'$.unread'),0)),0)
FROM chats
WHERE jid <> ?
  AND COALESCE(json_extract(data,'$.kind'),'') <> 'channel'
  AND jid NOT LIKE '%@newsletter'
  AND (COALESCE(json_extract(data,'$.muted'),0) = 0
    OR COALESCE(json_extract(data,'$.muted_until'),0) BETWEEN 1 AND ?)
  AND COALESCE(json_extract(data,'$.archived'),0) = 0
  AND COALESCE(json_extract(data,'$.unread'),0) > 0`, types.StatusBroadcastJID.String(), time.Now().Unix()).Scan(&total)
	if err != nil {
		return 0, err
	}
	return total, nil
}
