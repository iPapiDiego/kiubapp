package store

import (
	"context"
	"errors"
	"fmt"
	"os"
	"whatsapp-app/sidecar/internal/securedb"
)

// resetWAL closes readers, checkpoints deleted account data and removes SQLite's
// auxiliary files before returning the store to WAL mode for a future account.
// The caller holds the writer mutex and has already deleted account records.
func (s *Store) resetWAL(ctx context.Context) (result error) {
	s.readMu.Lock()
	defer s.readMu.Unlock()
	if err := s.readDB.Close(); err != nil {
		return err
	}
	reopened := false
	defer func() {
		if reopened {
			return
		}
		db, err := securedb.Open(s.path, s.key, securedb.Options{ReadOnly: true, MaxConns: 4})
		if err != nil {
			result = errors.Join(result, err)
			return
		}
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
	// disco lleno, una base ocupada o el cierre de la app no deben impedir cerrar
	// sesión; el plazo máximo acota la espera y el contexto la cancela.
	vacuumCtx, cancel := context.WithTimeout(ctx, securedb.VacuumLimit)
	_ = securedb.Vacuum(vacuumCtx, s.db)
	cancel()
	readDB, err := securedb.Open(s.path, s.key, securedb.Options{ReadOnly: true, MaxConns: 4})
	if err != nil {
		return err
	}
	s.readDB = readDB
	reopened = true
	if err := s.db.QueryRow("PRAGMA journal_mode=WAL").Scan(&mode); err != nil {
		return err
	}
	if mode != "wal" {
		return fmt.Errorf("cannot enable SQLite WAL")
	}
	return nil
}
