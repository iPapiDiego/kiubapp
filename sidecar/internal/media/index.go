package media

import (
	"container/list"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const stagedDir = "staged"

// mediaKind clasifica el contenido cacheado para el desglose de uso.
type mediaKind uint8

const (
	kindPhoto mediaKind = iota
	kindVideo
	kindAudio
	kindDocument
	kindOther
)

// cacheEntry es la entrada en memoria del índice de la caché.
type cacheEntry struct {
	path string
	size int64
	at   time.Time
	kind mediaKind
	elem *list.Element
}

// Usage expone el uso de la caché por tipo, sin rutas ni nombres privados.
type Usage struct {
	UsedBytes      int64 `json:"used_bytes"`
	LimitBytes     int64 `json:"limit_bytes"`
	PhotosBytes    int64 `json:"photos_bytes"`
	VideosBytes    int64 `json:"videos_bytes"`
	AudiosBytes    int64 `json:"audios_bytes"`
	DocumentsBytes int64 `json:"documents_bytes"`
	OthersBytes    int64 `json:"others_bytes"`
}

func kindForMIME(mime string) mediaKind {
	base := strings.ToLower(strings.TrimSpace(strings.Split(mime, ";")[0]))
	switch {
	case base == "image/jpeg", base == "image/jpg", base == "image/png":
		return kindPhoto
	case base == "image/webp":
		// WhatsApp usa WebP para stickers; se agrupan con «otros».
		return kindOther
	case strings.HasPrefix(base, "video/"):
		return kindVideo
	case strings.HasPrefix(base, "audio/"):
		return kindAudio
	case base == "application/pdf", base == "text/plain":
		return kindDocument
	default:
		return kindOther
	}
}

func kindForPath(path string) mediaKind {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".jpg", ".jpeg", ".png":
		return kindPhoto
	case ".mp4", ".mov":
		return kindVideo
	case ".ogg", ".mp3", ".m4a", ".wav":
		return kindAudio
	case ".pdf", ".txt":
		return kindDocument
	default:
		return kindOther
	}
}

// ensureIndexLocked construye el índice una sola vez leyendo la carpeta.
func (c *Cache) ensureIndexLocked() error {
	if c.entries != nil && c.order != nil {
		return nil
	}
	c.entries = make(map[string]*cacheEntry)
	c.order = list.New()
	c.total = 0
	entries, err := os.ReadDir(c.dir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	type found struct {
		path string
		size int64
		at   time.Time
		kind mediaKind
	}
	var files []found
	for _, de := range entries {
		name := de.Name()
		p := filepath.Join(c.dir, name)
		// Copias temporales de adjuntos (las gestiona Tauri): ni cuentan ni se expulsan.
		if name == stagedDir && de.IsDir() {
			continue
		}
		if strings.HasPrefix(name, ".incoming-") {
			if err := os.Remove(p); err != nil && !os.IsNotExist(err) {
				return err
			}
			continue
		}
		info, err := de.Info()
		if err != nil {
			if os.IsNotExist(err) {
				continue
			}
			return err
		}
		if !info.Mode().IsRegular() {
			return errInvalidCacheEntry
		}
		files = append(files, found{p, info.Size(), info.ModTime(), kindForPath(p)})
	}
	sort.Slice(files, func(i, j int) bool {
		if files[i].at.Equal(files[j].at) {
			return files[i].path < files[j].path
		}
		return files[i].at.Before(files[j].at)
	})
	for _, f := range files {
		c.appendEntryLocked(f.path, f.size, f.at, f.kind)
	}
	return nil
}

func (c *Cache) appendEntryLocked(path string, size int64, at time.Time, kind mediaKind) *cacheEntry {
	e := &cacheEntry{path: path, size: size, at: at, kind: kind}
	e.elem = c.order.PushBack(e)
	c.entries[path] = e
	c.total += size
	return e
}

// absorbDirLocked suma al índice los archivos regulares nuevos de la carpeta
// (miniaturas de QuickLook escritas por Rust). Los temporales y staged quedan fuera.
func (c *Cache) absorbDirLocked() {
	if c.entries == nil {
		return
	}
	entries, err := os.ReadDir(c.dir)
	if err != nil {
		return
	}
	for _, de := range entries {
		name := de.Name()
		if name == stagedDir || strings.HasPrefix(name, ".incoming-") || !de.Type().IsRegular() {
			continue
		}
		p := filepath.Join(c.dir, name)
		if _, ok := c.entries[p]; ok {
			continue
		}
		info, err := de.Info()
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		c.appendEntryLocked(p, info.Size(), info.ModTime(), kindForPath(p))
	}
}

// dropEntryLocked quita una entrada del índice y, si se pide, del disco.
func (c *Cache) dropEntryLocked(e *cacheEntry, removeDisk bool) error {
	if removeDisk {
		if err := os.Remove(e.path); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	c.order.Remove(e.elem)
	if current := c.entries[e.path]; current == e {
		delete(c.entries, e.path)
	}
	c.total -= e.size
	if c.total < 0 {
		c.total = 0
	}
	return nil
}

func (c *Cache) touchEntryLocked(e *cacheEntry, at time.Time) {
	e.at = at
	c.order.MoveToBack(e.elem)
}

// replaceEntryLocked registra el archivo publicado sustituyendo la entrada previa.
func (c *Cache) replaceEntryLocked(path string, size int64, at time.Time, kind mediaKind) {
	if old := c.entries[path]; old != nil {
		_ = c.dropEntryLocked(old, false)
	}
	c.appendEntryLocked(path, size, at, kind)
}

// oldestEntryLocked devuelve la entrada usada hace más tiempo, saltando skipPath.
func (c *Cache) oldestEntryLocked(skipPath string) *cacheEntry {
	for el := c.order.Front(); el != nil; el = el.Next() {
		e, ok := el.Value.(*cacheEntry)
		if !ok || e == nil {
			continue
		}
		if e.path == skipPath {
			continue
		}
		return e
	}
	return nil
}

// fitLocked libera lo más antiguo hasta que quepa extra dentro del límite.
func (c *Cache) fitLocked(extra int64, skipPath string) error {
	var skipSize int64
	if skipPath != "" {
		if e := c.entries[skipPath]; e != nil {
			skipSize = e.size
		}
	}
	for c.total-skipSize+c.reserved+extra > c.limit {
		e := c.oldestEntryLocked(skipPath)
		if e == nil {
			return errCacheCapacity
		}
		if err := c.dropEntryLocked(e, true); err != nil {
			return err
		}
	}
	return nil
}

// reconcileLocked corrige el índice si un archivo desapareció o cambió de tamaño.
func (c *Cache) reconcileLocked() {
	for el := c.order.Front(); el != nil; {
		next := el.Next()
		e, ok := el.Value.(*cacheEntry)
		if !ok || e == nil {
			el = next
			continue
		}
		info, err := os.Lstat(e.path)
		if err != nil || !info.Mode().IsRegular() {
			if info != nil {
				_ = os.Remove(e.path)
			}
			_ = c.dropEntryLocked(e, false)
		} else if info.Size() != e.size {
			c.total += info.Size() - e.size
			e.size = info.Size()
			if c.total < 0 {
				c.total = 0
			}
		}
		el = next
	}
}

// Usage devuelve el uso actual de la caché y su desglose por tipo.
func (c *Cache) Usage() Usage {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil || c.order == nil {
		if err := c.ensureIndexLocked(); err != nil {
			return Usage{LimitBytes: c.limit}
		}
	}
	c.absorbDirLocked()
	c.reconcileLocked()
	usage := Usage{LimitBytes: c.limit}
	for _, e := range c.entries {
		usage.UsedBytes += e.size
		switch e.kind {
		case kindPhoto:
			usage.PhotosBytes += e.size
		case kindVideo:
			usage.VideosBytes += e.size
		case kindAudio:
			usage.AudiosBytes += e.size
		case kindDocument:
			usage.DocumentsBytes += e.size
		default:
			usage.OthersBytes += e.size
		}
	}
	return usage
}

// Stats es un alias de Usage para consultas de solo lectura.
func (c *Cache) Stats() Usage { return c.Usage() }
