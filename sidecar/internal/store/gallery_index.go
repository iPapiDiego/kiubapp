package store

import "context"

// createGalleryIndex is safe to retry: SQLite creates the index atomically, and
// older versions can open the resulting database without a schema migration.
func (s *Store) createGalleryIndex() error {
	return s.createGalleryIndexContext(context.Background())
}

func (s *Store) createGalleryIndexContext(ctx context.Context) error {
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	_, err := s.db.ExecContext(ctx, `CREATE INDEX IF NOT EXISTS message_starred_gallery ON messages(timestamp DESC,id DESC,chat_jid DESC) WHERE json_extract(data,'$.starred')=1`)
	return err
}
