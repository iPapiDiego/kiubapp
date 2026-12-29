package media

import (
	"path/filepath"
	"strings"
)

// Remove borra del disco el archivo de un mensaje y su vista reducida. La clave
// es por chat y mensaje: ningún otro mensaje los comparte.
func (c *Cache) Remove(chat, id string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.ensureRoot(); err != nil {
		return err
	}
	if err := c.ensureIndexLocked(); err != nil {
		return err
	}
	c.absorbDirLocked()
	keys := map[string]bool{
		key(chat, id): true, key(previewSpace+chat, id): true,
		key(SoundSpace+chat, id): true, key(QuickLookSpace+chat, id): true,
	}
	for path, entry := range c.entries {
		name := filepath.Base(path)
		if keys[strings.TrimSuffix(name, filepath.Ext(name))] {
			if err := c.dropEntryLocked(entry, true); err != nil {
				return err
			}
		}
	}
	return nil
}
