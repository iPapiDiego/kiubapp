package store

import (
	"database/sql"
	"errors"
)

// UpdateLastPreview actualiza solo un chat existente y su último mensaje.
func (s *Store) UpdateLastPreview(jid, id, preview string) (Chat, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	chat, err := s.get(jid)
	if errors.Is(err, sql.ErrNoRows) {
		return Chat{}, false, nil
	}
	if err != nil {
		return Chat{}, false, err
	}
	if chat.Last == nil || chat.Last.ID != id {
		return chat, false, nil
	}
	chat.Last.Preview = DisplayPreview(preview)
	if err = s.put(chat); err != nil {
		return Chat{}, false, err
	}
	return chat, true, nil
}
