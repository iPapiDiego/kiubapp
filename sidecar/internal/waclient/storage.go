package waclient

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"whatsapp-app/sidecar/internal/media"
)

// StorageUsage resume el uso de la caché multimedia y de los datos de sesión.
type StorageUsage struct {
	media.Usage
	ChatsSessionBytes int64 `json:"chats_session_bytes"`
}

// StorageUsage devuelve solo cantidades, sin rutas ni nombres de archivos.
func (c *Client) StorageUsage() (StorageUsage, error) {
	_, finish, ok := c.startOperation()
	if !ok {
		return StorageUsage{}, errors.New("operation unavailable")
	}
	defer finish()
	if c.media == nil {
		return StorageUsage{}, errors.New("cache unavailable")
	}
	usage := c.media.Usage()
	return StorageUsage{
		Usage:             usage,
		ChatsSessionBytes: directoryBytes(c.dataDir, c.media.Dir()),
	}, nil
}

// directoryBytes suma archivos regulares del directorio de sesión, sin seguir
// enlaces simbólicos y sin contar una caché que viva dentro de él.
func directoryBytes(root, exclude string) int64 {
	if root == "" {
		return 0
	}
	root = filepath.Clean(root)
	exclude = filepath.Clean(exclude)
	var total int64
	_ = filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			if path == root {
				return fs.SkipAll
			}
			return nil
		}
		if path != root && (path == exclude || strings.HasPrefix(path, exclude+string(os.PathSeparator))) {
			if entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return nil
		}
		if entry.IsDir() {
			return nil
		}
		if !entry.Type().IsRegular() {
			return nil
		}
		info, infoErr := entry.Info()
		if infoErr == nil && info.Mode().IsRegular() {
			total += info.Size()
		}
		return nil
	})
	return total
}
