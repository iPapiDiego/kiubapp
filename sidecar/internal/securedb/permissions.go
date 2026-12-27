package securedb

import (
	"errors"
	"os"
)

func secureAuxPermissions(path string) error {
	for _, suffix := range []string{"-wal", "-shm", "-journal"} {
		if err := os.Chmod(path+suffix, 0600); err != nil && !errors.Is(err, os.ErrNotExist) {
			return errors.New("no se pudieron proteger los archivos auxiliares")
		}
	}
	return nil
}
