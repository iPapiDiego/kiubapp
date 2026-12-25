// Package media administra archivos descifrados en una caché privada acotada.
package media

import (
	"container/list"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
)

// MaxBytes es el límite total de la caché multimedia (10 GB).
const MaxBytes int64 = 10 * 1024 * 1024 * 1024

// MaxItemBytes es el tamaño máximo de cada archivo cacheado.
const MaxItemBytes int64 = 100 * 1024 * 1024

// MinFreeBytes es el margen libre que se intenta conservar en el disco.
const MinFreeBytes int64 = 1024 * 1024 * 1024

// DiskCushionBytes es el colchón extra que debe caber junto al archivo a escribir.
const DiskCushionBytes int64 = 200 * 1024 * 1024

var (
	// ErrLowDiskSpace indica que no hay espacio libre suficiente ni borrando la caché.
	ErrLowDiskSpace      = errors.New("insufficient free disk space")
	errCacheCapacity     = errors.New("cache capacity")
	errInvalidCacheEntry = errors.New("invalid cache entry")
	errCacheCleared      = errors.New("cache cleared")
)

type Cache struct {
	dir         string
	limit       int64
	mu          sync.Mutex
	generation  uint64
	downloads   map[string]*downloadResult
	entries     map[string]*cacheEntry
	order       *list.List
	total       int64
	reserved    int64
	minFree     int64
	diskCushion int64
	freeSpace   func(string) (int64, error)
}

type downloadResult struct {
	done chan struct{}
	path string
	size int64
	err  error
}

func diskFree(path string) (int64, error) {
	var stat syscall.Statfs_t
	if err := syscall.Statfs(path, &stat); err != nil {
		return 0, err
	}
	free := uint64(stat.Bavail) * uint64(stat.Bsize)
	if free > uint64(^uint64(0)>>1) {
		return int64(^uint64(0) >> 1), nil
	}
	return int64(free), nil
}

func Open(dir string) (*Cache, error) {
	if dir == "" {
		return nil, errors.New("cache required")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	info, err := os.Lstat(dir)
	if err != nil || info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
		return nil, errors.New("invalid cache root")
	}
	if err := os.Chmod(dir, 0700); err != nil {
		return nil, err
	}
	c := &Cache{
		dir:         dir,
		limit:       MaxBytes,
		minFree:     MinFreeBytes,
		diskCushion: DiskCushionBytes,
		freeSpace:   diskFree,
	}
	if err := c.ensureIndexLocked(); err != nil {
		return nil, err
	}
	if err := c.fitLocked(0, ""); err != nil {
		return nil, err
	}
	return c, nil
}

func (c *Cache) Dir() string { return c.dir }

func (c *Cache) ensureRoot() error {
	if err := os.MkdirAll(c.dir, 0700); err != nil {
		return err
	}
	info, err := os.Lstat(c.dir)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return errors.New("invalid cache root")
	}
	return os.Chmod(c.dir, 0700)
}

func key(chat, id string) string {
	sum := sha256.Sum256([]byte(chat + "\x00" + id))
	return hex.EncodeToString(sum[:])
}

func extension(mime string) string {
	switch strings.ToLower(strings.Split(mime, ";")[0]) {
	case "image/jpeg":
		return ".jpg"
	case "image/png":
		return ".png"
	case "image/webp":
		return ".webp"
	case "video/mp4":
		return ".mp4"
	case "audio/ogg", "application/ogg":
		return ".ogg"
	case "audio/mpeg":
		return ".mp3"
	case "audio/mp4":
		return ".m4a"
	case "audio/wav", "audio/x-wav":
		return ".wav"
	case "application/pdf":
		return ".pdf"
	case "text/plain":
		return ".txt"
	case "text/markdown":
		return ".md"
	case "text/csv":
		return ".csv"
	case "application/json":
		return ".json"
	}
	return ".bin"
}

func (c *Cache) path(chat, id, mime string) string {
	return filepath.Join(c.dir, key(chat, id)+extension(mime))
}

// Get actualiza la fecha de uso y devuelve el archivo si sigue en disco.
func (c *Cache) Get(chat, id, mime string) (string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.ensureRoot() != nil {
		return "", false
	}
	if err := c.ensureIndexLocked(); err != nil {
		return "", false
	}
	p := c.path(chat, id, mime)
	e := c.entries[p]
	if e == nil {
		e = c.adoptLegacyLocked(p)
	}
	if e == nil {
		return "", false
	}
	info, err := os.Lstat(p)
	if err != nil || !info.Mode().IsRegular() {
		_ = c.dropEntryLocked(e, false)
		return "", false
	}
	now := time.Now()
	if os.Chtimes(p, now, now) != nil {
		return "", false
	}
	c.touchEntryLocked(e, now)
	return p, true
}

// adoptLegacyLocked renombra a su extensión un documento que antes se guardaba
// como .bin, sin copiarlo, y mueve su entrada del índice.
func (c *Cache) adoptLegacyLocked(target string) *cacheEntry {
	ext := filepath.Ext(target)
	if ext != ".md" && ext != ".csv" && ext != ".json" {
		return nil
	}
	legacy := strings.TrimSuffix(target, ext) + ".bin"
	e := c.entries[legacy]
	if e == nil || os.Rename(legacy, target) != nil {
		return nil
	}
	delete(c.entries, legacy)
	e.path = target
	c.entries[target] = e
	return e
}

// ensureFreeSpaceLocked calcula una sola vez lo que falta para el margen y
// borra de lo más antiguo como mucho esa cantidad. No vuelve a consultar el
// disco tras cada borrado (APFS puede tardar en reflejar el espacio liberado);
// solo falla si el espacio inicial más lo liberado no cubre el archivo que se
// va a escribir y el colchón de seguridad.
func (c *Cache) ensureFreeSpaceLocked(incoming int64) error {
	if c.freeSpace == nil || c.minFree <= 0 {
		return nil
	}
	free, err := c.freeSpace(c.dir)
	if err != nil {
		return nil
	}
	if incoming < 0 {
		incoming = 0
	}
	cushion := c.diskCushion
	if cushion <= 0 {
		cushion = DiskCushionBytes
	}
	deficit := c.minFree - free
	var freed int64
	for freed < deficit {
		e := c.oldestEntryLocked("")
		if e == nil {
			break
		}
		size := e.size
		removeErr := os.Remove(e.path)
		if removeErr != nil && !os.IsNotExist(removeErr) {
			return removeErr
		}
		_ = c.dropEntryLocked(e, false)
		if removeErr == nil {
			freed += size
		}
	}
	if free+freed < incoming+cushion {
		return ErrLowDiskSpace
	}
	return nil
}

// readerSize aprovecha lector con tamaño conocido para el cálculo de espacio.
func readerSize(r io.Reader) int64 {
	if sized, ok := r.(interface{ Len() int }); ok {
		if n := sized.Len(); n > 0 {
			return int64(n)
		}
	}
	return 0
}

// Put escribe de manera atómica; los archivos temporales comparten el límite.
func (c *Cache) Put(chat, id, mime string, r io.Reader) (string, int64, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.ensureRoot(); err != nil {
		return "", 0, err
	}
	if err := c.ensureIndexLocked(); err != nil {
		return "", 0, err
	}
	if err := c.ensureFreeSpaceLocked(readerSize(r)); err != nil {
		return "", 0, err
	}
	f, err := os.CreateTemp(c.dir, ".incoming-")
	if err != nil {
		return "", 0, err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	target := c.path(chat, id, mime)
	writer := &cacheWriter{cache: c, file: f, temp: tmp, target: target}
	n, err := io.Copy(writer, io.LimitReader(r, MaxItemBytes+1))
	if err == nil && n > MaxItemBytes {
		err = errors.New("media too large")
	}
	if err == nil {
		err = f.Chmod(0600)
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return "", 0, err
	}
	if err = c.fitLocked(n, target); err != nil {
		return "", 0, err
	}
	if err = os.Rename(tmp, target); err != nil {
		return "", 0, err
	}
	c.replaceEntryLocked(target, n, time.Now(), kindForMIME(mime))
	return target, n, nil
}

func (c *Cache) Clear() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.generation++
	c.downloads = nil
	c.reserved = 0
	if err := os.RemoveAll(c.dir); err != nil {
		return err
	}
	if err := os.MkdirAll(c.dir, 0700); err != nil {
		return err
	}
	if err := os.Chmod(c.dir, 0700); err != nil {
		return err
	}
	c.entries = make(map[string]*cacheEntry)
	c.order = list.New()
	c.total = 0
	return nil
}

type LimitedFile struct {
	*os.File
	onProgress func(int64)
	max        int64
}

// ReadFrom evita que io.Copy use el método promovido de os.File y omita el límite.
func (f *LimitedFile) ReadFrom(r io.Reader) (int64, error) { return io.Copy(struct{ io.Writer }{f}, r) }
func (f *LimitedFile) Write(p []byte) (int, error) {
	pos, err := f.Seek(0, io.SeekCurrent)
	if err != nil {
		return 0, err
	}
	if int64(len(p))+pos > f.max {
		return 0, errors.New("media too large")
	}
	n, err := f.File.Write(p)
	if f.onProgress != nil {
		f.onProgress(pos + int64(n))
	}
	return n, err
}
func (f *LimitedFile) WriteAt(p []byte, off int64) (int, error) {
	if off < 0 || off+int64(len(p)) > f.max {
		return 0, errors.New("media too large")
	}
	n, err := f.File.WriteAt(p, off)
	if f.onProgress != nil {
		f.onProgress(off + int64(n))
	}
	return n, err
}
func (f *LimitedFile) Truncate(n int64) error {
	if n < 0 || n > f.max {
		return errors.New("media too large")
	}
	return f.File.Truncate(n)
}

// Download limita las escrituras antes de publicar el fichero descifrado.
func (c *Cache) Download(chat, id, mime string, expected int64, run func(*LimitedFile) error, progress func(int64)) (string, int64, error) {
	c.mu.Lock()
	p := c.path(chat, id, mime)
	if pending := c.downloads[p]; pending != nil {
		c.mu.Unlock()
		<-pending.done
		return pending.path, pending.size, pending.err
	}
	if c.downloads == nil {
		c.downloads = make(map[string]*downloadResult)
	}
	result := &downloadResult{done: make(chan struct{})}
	c.downloads[p] = result
	generation := c.generation
	c.mu.Unlock()
	result.path, result.size, result.err = c.download(p, mime, expected, generation, run, progress)
	c.mu.Lock()
	if c.downloads[p] == result {
		delete(c.downloads, p)
	}
	close(result.done)
	c.mu.Unlock()
	return result.path, result.size, result.err
}

func (c *Cache) download(target, mime string, expected int64, generation uint64, run func(*LimitedFile) error, progress func(int64)) (string, int64, error) {
	c.mu.Lock()
	if generation != c.generation {
		c.mu.Unlock()
		return "", 0, errCacheCleared
	}
	if err := c.ensureRoot(); err != nil {
		c.mu.Unlock()
		return "", 0, err
	}
	if err := c.ensureIndexLocked(); err != nil {
		c.mu.Unlock()
		return "", 0, err
	}
	if err := c.ensureFreeSpaceLocked(min(expected, MaxItemBytes)); err != nil {
		c.mu.Unlock()
		return "", 0, err
	}
	reserve := c.limit
	if maxReserve := MaxItemBytes + 64; reserve > maxReserve {
		reserve = maxReserve
	}
	if expected > 0 && expected <= MaxItemBytes && expected <= c.limit-64 {
		reserve = expected + 64
		if reserve > c.limit {
			reserve = c.limit
		}
	}
	if err := c.fitLocked(reserve, target); err != nil {
		c.mu.Unlock()
		return "", 0, err
	}
	c.reserved += reserve
	f, err := os.CreateTemp(c.dir, ".incoming-")
	c.mu.Unlock()
	if err != nil {
		c.releaseReserve(reserve, generation)
		return "", 0, err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	limited := &LimitedFile{File: f, max: reserve, onProgress: progress}
	err = run(limited)
	var n int64
	if err == nil {
		info, e := f.Stat()
		err = e
		if e == nil {
			n = info.Size()
			if n > c.limit || n > MaxItemBytes || (expected > 0 && n > expected) {
				err = errors.New("media too large")
			}
		}
	}
	if err == nil {
		err = f.Chmod(0600)
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		c.releaseReserve(reserve, generation)
		return "", 0, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if generation != c.generation {
		return "", 0, errCacheCleared
	}
	if c.reserved >= reserve {
		c.reserved -= reserve
	} else {
		c.reserved = 0
	}
	if err = c.fitLocked(n, target); err != nil {
		return "", 0, err
	}
	if err = os.Rename(tmp, target); err != nil {
		return "", 0, err
	}
	c.replaceEntryLocked(target, n, time.Now(), kindForMIME(mime))
	return target, n, nil
}

func (c *Cache) releaseReserve(reserve int64, generation uint64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if generation != c.generation {
		return
	}
	if c.reserved >= reserve {
		c.reserved -= reserve
	} else {
		c.reserved = 0
	}
}

type cacheWriter struct {
	cache   *Cache
	file    *os.File
	temp    string
	target  string
	written int64
}

func (w *cacheWriter) Write(p []byte) (int, error) {
	size := w.written + int64(len(p))
	if size > w.cache.limit || size > MaxItemBytes {
		return 0, errCacheCapacity
	}
	if err := w.cache.fitLocked(size, w.target); err != nil {
		return 0, err
	}
	n, err := w.file.Write(p)
	w.written += int64(n)
	return n, err
}
