package waclient

import "os"

type avatarDownloadKey struct {
	raw     string
	preview bool
}

// beginAvatarDownload registra una escritura de la caché de fotos en vuelo.
// El testigo y la sesión deben seguir vigentes para escribir el archivo.
func (c *Client) beginAvatarDownload(raw string, preview bool) (uint64, uint64) {
	c.avatarMu.Lock()
	defer c.avatarMu.Unlock()
	c.avatarSeq++
	if c.avatarInFlight == nil {
		c.avatarInFlight = make(map[avatarDownloadKey]uint64)
	}
	c.avatarInFlight[avatarDownloadKey{raw: raw, preview: preview}] = c.avatarSeq
	return c.avatarSeq, c.avatarSession
}

func (c *Client) finishAvatarDownload(raw string, preview bool, token uint64) {
	c.avatarMu.Lock()
	defer c.avatarMu.Unlock()
	key := avatarDownloadKey{raw: raw, preview: preview}
	if c.avatarInFlight[key] == token {
		delete(c.avatarInFlight, key)
	}
}

func (c *Client) avatarDownloadCurrentLocked(raw string, preview bool, token, session uint64) bool {
	return c.avatarSession == session && c.avatarInFlight[avatarDownloadKey{raw: raw, preview: preview}] == token
}

// writeAvatarCache comprueba y escribe bajo el mismo candado: una invalidación
// o cierre de sesión no puede intercalarse entre la comprobación y la escritura.
func (c *Client) writeAvatarCache(raw string, preview bool, token, session uint64, path string, out []byte) (bool, error) {
	c.avatarMu.Lock()
	defer c.avatarMu.Unlock()
	if !c.avatarDownloadCurrentLocked(raw, preview, token, session) {
		return false, nil
	}
	if err := os.WriteFile(path, out, 0600); err != nil {
		return false, err
	}
	if err := os.Chmod(path, 0600); err != nil {
		return false, err
	}
	delete(c.avatarInFlight, avatarDownloadKey{raw: raw, preview: preview})
	return true, nil
}

// removeAvatarCache borra las copias solo si la descarga sigue vigente.
func (c *Client) removeAvatarCache(raw string, preview bool, token, session uint64, paths ...string) bool {
	c.avatarMu.Lock()
	defer c.avatarMu.Unlock()
	if !c.avatarDownloadCurrentLocked(raw, preview, token, session) {
		return false
	}
	for _, path := range paths {
		_ = os.Remove(path)
	}
	delete(c.avatarInFlight, avatarDownloadKey{raw: raw, preview: preview})
	return true
}

// invalidateAvatarDownloads descarta las descargas en vuelo del JID (ambas
// variantes, miniatura y grande) sin tocar las de otros JID.
func (c *Client) invalidateAvatarDownloads(raw string) {
	c.avatarMu.Lock()
	defer c.avatarMu.Unlock()
	for key := range c.avatarInFlight {
		if key.raw == raw {
			delete(c.avatarInFlight, key)
		}
	}
}

// invalidateAvatarSession invalida todas las descargas anteriores al cierre de
// sesión, cambio de cuenta o cierre de la app.
func (c *Client) invalidateAvatarSession() {
	c.avatarMu.Lock()
	defer c.avatarMu.Unlock()
	c.avatarSession++
	clear(c.avatarInFlight)
}
