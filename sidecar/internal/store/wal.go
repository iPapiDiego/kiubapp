package store

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
)

// resetWAL closes readers, checkpoints deleted account data and removes SQLite's
// auxiliary files before returning the store to WAL mode for a future account.
// The caller holds the writer mutex and has already deleted account records.
func (s *Store) resetWAL() (result error) {
	s.readMu.Lock()
	defer s.readMu.Unlock()
	if err := s.readDB.Close(); err != nil {
		return err
	}
	defer func() {
		db, err := sql.Open("sqlite", s.uri)
		if err != nil {
			result = errors.Join(result, err)
			return
		}
		db.SetMaxOpenConns(4)
		s.readDB = db
	}()
	var mode string
	if err := s.db.QueryRow("PRAGMA journal_mode=DELETE").Scan(&mode); err != nil {
		return err
	}
	if mode != "delete" {
		return fmt.Errorf("cannot close SQLite WAL")
	}
	for _, suffix := range []string{"-wal", "-shm"} {
		if err := os.Remove(s.path + suffix); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	// Compacta los restos anteriores a secure_delete. Es limpieza adicional: un
	// disco lleno o una base ocupada no deben impedir cerrar sesión.
	_, _ = s.db.Exec("VACUUM")
	if err := s.db.QueryRow("PRAGMA journal_mode=WAL").Scan(&mode); err != nil {
		return err
	}
	if mode != "wal" {
		return fmt.Errorf("cannot enable SQLite WAL")
	}
	return nil
}
