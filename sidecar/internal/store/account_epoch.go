package store

import "github.com/google/uuid"

// AccountEpoch identifies this private account without exposing its JID.
func (s *Store) AccountEpoch() (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	candidate, err := uuid.NewRandom()
	if err != nil {
		return "", err
	}
	if _, err := s.db.Exec(`INSERT OR IGNORE INTO app_metadata(key,value) VALUES('account_epoch',?)`, candidate.String()); err != nil {
		return "", err
	}
	var epoch string
	if err := s.db.QueryRow(`SELECT value FROM app_metadata WHERE key='account_epoch'`).Scan(&epoch); err != nil {
		return "", err
	}
	return epoch, nil
}
