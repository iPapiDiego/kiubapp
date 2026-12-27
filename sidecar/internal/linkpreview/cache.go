package linkpreview

import (
	"context"
	"sync"
	"time"

	"github.com/google/uuid"
)

type entry struct {
	token   string
	preview Preview
	at      time.Time
}
type Cache struct {
	mu      sync.Mutex
	entries []entry
	epoch   uint64
}

func NewCache() *Cache { return &Cache{} }

// Generation identifica la cuenta para invalidar consultas en vuelo al vaciar.
func (c *Cache) Generation() uint64 { c.mu.Lock(); defer c.mu.Unlock(); return c.epoch }
func (c *Cache) put(p Preview) string {
	token := uuid.NewString()
	p.Thumb = append([]byte(nil), p.Thumb...)
	c.entries = append(c.entries, entry{token, p, time.Now()})
	if len(c.entries) > 32 {
		c.entries = c.entries[len(c.entries)-32:]
	}
	return token
}
func (c *Cache) Put(p Preview) string { c.mu.Lock(); defer c.mu.Unlock(); return c.put(p) }

// PutCurrent no permite que una consulta cancelada o de otra cuenta repueble la caché.
func (c *Cache) PutCurrent(ctx context.Context, generation uint64, p Preview) (string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if ctx.Err() != nil || generation != c.epoch {
		return "", false
	}
	return c.put(p), true
}

func (c *Cache) Get(token, text string) (Preview, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, e := range c.entries {
		if e.token == token && time.Since(e.at) < 10*time.Minute {
			for _, s := range linksInText(text) {
				if s == e.preview.URL {
					p := e.preview
					p.Thumb = append([]byte(nil), p.Thumb...)
					return p, true
				}
			}
		}
	}
	return Preview{}, false
}
func (c *Cache) Clear() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.entries = nil
	c.epoch++
}
