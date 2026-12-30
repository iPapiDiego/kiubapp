package waclient

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"whatsapp-app/sidecar/internal/backup"
	"whatsapp-app/sidecar/internal/securedb"
	"whatsapp-app/sidecar/internal/store"
)

// startupEvents avisa de la fase migrating una sola vez durante el arranque.
type startupEvents struct {
	emit      Emit
	migrating bool
}

func (s *startupEvents) reportMigrating() {
	if s == nil || s.emit == nil || s.migrating {
		return
	}
	s.migrating = true
	s.emit("storage_state", map[string]any{"phase": "migrating"})
}

func (s *startupEvents) step(step string) error {
	if step == "copy" {
		s.reportMigrating()
	}
	return nil
}

func (s *startupEvents) securedbHooks() securedb.Hooks {
	return securedb.Hooks{Step: s.step}
}

func (s *startupEvents) backupHooks() backup.Hooks {
	return backup.Hooks{Step: s.step}
}

func restorePending(dir string) bool {
	for _, path := range []string{
		filepath.Join(dir, "copia", "restaurar"),
		filepath.Join(dir, "copia", "restaurando.json"),
	} {
		if _, err := os.Lstat(path); err == nil {
			return true
		}
	}
	return false
}

func restorePointerExists(dir string) bool {
	_, err := os.Lstat(filepath.Join(dir, "copia", "restaurando.json"))
	return err == nil
}

// restoreAtStartup atiende la restauración antes de tocar las bases.
func restoreAtStartup(dir string, master securedb.Key, events *startupEvents) (string, error) {
	pending := restorePending(dir)
	restored, err := backup.Restore(context.Background(), dir, master, events.backupHooks())
	if err != nil {
		if errors.Is(err, securedb.ErrKey) {
			return "", securedb.ErrKey
		}
		if restorePointerExists(dir) {
			return "", backup.ErrBackup
		}
		if pending {
			return "failed", nil
		}
		return "", err
	}
	if restored {
		return "done", nil
	}
	if pending {
		return "failed", nil
	}
	return "", nil
}

func migrateChatsForBackup(dir string, master securedb.Key, hooks securedb.Hooks) error {
	path := filepath.Join(dir, "chats.db")
	key := master.Derive("chats.db")
	defer clear(key[:])
	_, err := securedb.Migrate(context.Background(), path, key, hooks)
	return err
}

func ensureBackupAtStartup(dir string, master securedb.Key, events *startupEvents) error {
	_, err := backup.Ensure(context.Background(), dir, master, events.backupHooks())
	return err
}

func finishSkipAtStartup(dir string) {
	if err := backup.FinishSkip(dir); err != nil {
		warnTechnical("no se pudo cerrar el arranque sin copia")
	}
}

func markStartupAccount(dir string, chats *store.Store) error {
	epoch, err := chats.AccountEpoch()
	if err != nil {
		return errors.New("no se pudo preparar la cuenta")
	}
	_ = backup.MarkAccount(dir, epoch)
	return nil
}

func warnTechnical(message string) {
	_, _ = fmt.Fprintln(os.Stderr, "warn: "+message)
}

func (c *Client) markAccountEpochBestEffort() {
	if c.chats == nil || c.dataDir == "" {
		return
	}
	epoch, err := c.chats.AccountEpoch()
	if err == nil {
		_ = backup.MarkAccount(c.dataDir, epoch)
	}
}

// RestoreOutcome indica "done" o "failed" si el arranque atendió una restauración.
func (c *Client) RestoreOutcome() string { return c.restoreOutcome }
