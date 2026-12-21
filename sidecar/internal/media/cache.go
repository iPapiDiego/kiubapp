// Package media administra archivos descifrados en una caché privada acotada.
package media

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const MaxBytes int64 = 500 * 1024 * 1024
const MaxItemBytes int64 = 100 * 1024 * 1024

type Cache struct {
	dir        string
	limit      int64
	mu         sync.Mutex
	generation uint64
	downloads  map[string]*downloadResult
}

type downloadResult struct {
	done chan struct{}
	path string
	size int64
	err  error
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
	c := &Cache{dir: dir, limit: MaxBytes}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".incoming-") {
			if err := os.Remove(filepath.Join(dir, entry.Name())); err != nil {
				return nil, err
			}
		}
	}
	if err = c.evict(0, "", ""); err != nil {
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
	}
	return ".bin"
}
func (c *Cache) path(chat, id, mime string) string {
	return filepath.Join(c.dir, key(chat, id)+extension(mime))
}

// Get actualiza la fecha de uso para el algoritmo LRU.
func (c *Cache) Get(chat, id, mime string) (string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.ensureRoot() != nil {
		return "", false
	}
	p := c.path(chat, id, mime)
	info, err := os.Lstat(p)
	if err != nil || !info.Mode().IsRegular() {
		return "", false
	}
	now := time.Now()
	if os.Chtimes(p, now, now) != nil {
		return "", false
	}
	return p, true
}

// Put escribe de manera atómica; los archivos temporales comparten el límite de tamaño.
func (c *Cache) Put(chat, id, mime string, r io.Reader) (string, int64, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.ensureRoot(); err != nil {
		return "", 0, err
	}
	f, err := os.CreateTemp(c.dir, ".incoming-")
	if err != nil {
		return "", 0, err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	writer := &cacheWriter{cache: c, file: f, temp: tmp}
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
	if err = c.evict(n, c.path(chat, id, mime), tmp); err != nil {
		return "", 0, err
	}
	p := c.path(chat, id, mime)
	if err = os.Rename(tmp, p); err != nil {
		return "", 0, err
	}
	return p, n, nil
}

type entry struct {
	path string
	size int64
	at   time.Time
}

func (c *Cache) evict(incoming int64, target, tmp string) error {
	entries, err := os.ReadDir(c.dir)
	if err != nil {
		return err
	}
	var files []entry
	var total int64
	for _, e := range entries {
		p := filepath.Join(c.dir, e.Name())
		if p == tmp || p == target {
			continue
		}
		if strings.HasPrefix(e.Name(), ".incoming-") {
			continue
		}
		info, err := e.Info()
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return errors.New("invalid cache entry")
		}
		total += info.Size()
		files = append(files, entry{p, info.Size(), info.ModTime()})
	}
	sort.Slice(files, func(i, j int) bool { return files[i].at.Before(files[j].at) })
	for _, f := range files {
		if total+incoming <= c.limit {
			break
		}
		if err := os.Remove(f.path); err != nil {
			return err
		}
		total -= f.size
	}
	if total+incoming > c.limit {
		return errors.New("cache capacity")
	}
	return nil
}
func (c *Cache) Clear() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.generation++
	c.downloads = nil
	if err := os.RemoveAll(c.dir); err != nil {
		return err
	}
	return os.MkdirAll(c.dir, 0700)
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
	key := c.path(chat, id, mime)
	if pending := c.downloads[key]; pending != nil {
		c.mu.Unlock()
		<-pending.done
		return pending.path, pending.size, pending.err
	}
	if c.downloads == nil {
		c.downloads = make(map[string]*downloadResult)
	}
	result := &downloadResult{done: make(chan struct{})}
	c.downloads[key] = result
	generation := c.generation
	c.mu.Unlock()
	result.path, result.size, result.err = c.download(key, expected, generation, run, progress)
	c.mu.Lock()
	if c.downloads[key] == result {
		delete(c.downloads, key)
	}
	close(result.done)
	c.mu.Unlock()
	return result.path, result.size, result.err
}

func (c *Cache) download(target string, expected int64, generation uint64, run func(*LimitedFile) error, progress func(int64)) (string, int64, error) {
	c.mu.Lock()
	if generation != c.generation {
		c.mu.Unlock()
		return "", 0, errors.New("cache cleared")
	}
	if err := c.ensureRoot(); err != nil {
		c.mu.Unlock()
		return "", 0, err
	}
	reserve := c.limit
	if expected > 0 && expected <= c.limit-64 {
		reserve = expected + 64
	}
	if err := c.evict(reserve, "", ""); err != nil {
		c.mu.Unlock()
		return "", 0, err
	}
	f, err := os.CreateTemp(c.dir, ".incoming-")
	c.mu.Unlock()
	if err != nil {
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
			if n > c.limit || (expected > 0 && n > expected) {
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
		return "", 0, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if generation != c.generation {
		return "", 0, errors.New("cache cleared")
	}
	if err = c.evict(n, target, tmp); err != nil {
		return "", 0, err
	}
	if err = os.Rename(tmp, target); err != nil {
		return "", 0, err
	}
	return target, n, nil
}

type cacheWriter struct {
	cache   *Cache
	file    *os.File
	temp    string
	written int64
}

func (w *cacheWriter) Write(p []byte) (int, error) {
	size := w.written + int64(len(p))
	if size > w.cache.limit || size > MaxItemBytes {
		return 0, errors.New("cache capacity")
	}
	if err := w.cache.evict(size, "", w.temp); err != nil {
		return 0, err
	}
	n, err := w.file.Write(p)
	w.written += int64(n)
	return n, err
}
