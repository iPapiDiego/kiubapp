package store

import "context"

// ChatJIDs returns a snapshot of identifiers without loading messages or chat content.
func (s *Store) ChatJIDs(ctx context.Context) (map[string]bool, error) {
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	rows, err := s.readDB.QueryContext(ctx, `SELECT jid FROM chats`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := make(map[string]bool)
	for rows.Next() {
		var jid string
		if err := rows.Scan(&jid); err != nil {
			return nil, err
		}
		ids[jid] = true
	}
	return ids, rows.Err()
}
