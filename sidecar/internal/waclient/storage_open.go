package waclient

import (
	"context"
	"path/filepath"

	"whatsapp-app/sidecar/internal/securedb"
)

// checkMigrationSpace comprueba el espacio de las dos bases juntas antes de
// copiar la primera.
func checkMigrationSpace(dir string, hooks securedb.Hooks) error {
	return securedb.CheckSpace(context.Background(), dir, []string{
		filepath.Join(dir, "session.db"), filepath.Join(dir, "chats.db"),
	}, hooks)
}
