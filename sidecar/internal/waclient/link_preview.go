package waclient

import (
	"context"
	"encoding/base64"
	"errors"
	"sync"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/linkpreview"
	"whatsapp-app/sidecar/internal/store"
)

func previewBody(text string, p linkpreview.Preview) *waE2E.Message {
	return &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String(text), MatchedText: proto.String(p.URL), Title: proto.String(p.Title), Description: proto.String(p.Description), JPEGThumbnail: p.Thumb, ThumbnailWidth: proto.Uint32(uint32(p.Width)), ThumbnailHeight: proto.Uint32(uint32(p.Height))}}
}
func previewStore(p linkpreview.Preview) *store.LinkPreview {
	return &store.LinkPreview{URL: p.URL, Domain: p.Domain, Title: p.Title, Description: p.Description, HasThumb: len(p.Thumb) > 0, Width: p.Width, Height: p.Height}
}

// BeginLinkPreview obtiene metadatos en segundo plano, ligados a la vida del cliente.
type previewRequests struct {
	mu        sync.Mutex
	active    map[string]context.CancelFunc
	cancelled map[string]time.Time
}

func (r *previewRequests) begin(parent context.Context, id string) (context.Context, func()) {
	ctx, cancel := context.WithCancel(parent)
	if id == "" {
		return ctx, cancel
	}
	r.mu.Lock()
	if r.active == nil {
		r.active = make(map[string]context.CancelFunc)
	}
	if r.cancelled == nil {
		r.cancelled = make(map[string]time.Time)
	}
	if _, found := r.cancelled[id]; found {
		cancel()
		delete(r.cancelled, id)
	} else {
		r.active[id] = cancel
	}
	r.mu.Unlock()
	return ctx, func() { r.mu.Lock(); delete(r.active, id); r.mu.Unlock(); cancel() }
}
func (r *previewRequests) stop(id string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.cancelled == nil {
		r.cancelled = make(map[string]time.Time)
	}
	if cancel := r.active[id]; cancel != nil {
		cancel()
		delete(r.active, id)
		return
	}
	for key, timestamp := range r.cancelled {
		if time.Since(timestamp) > time.Minute {
			delete(r.cancelled, key)
		}
	}
	if len(r.cancelled) >= 256 {
		var oldest string
		var when time.Time
		for key, timestamp := range r.cancelled {
			if oldest == "" || timestamp.Before(when) {
				oldest, when = key, timestamp
			}
		}
		delete(r.cancelled, oldest)
	}
	r.cancelled[id] = time.Now()
}

// CancelLinkPreview cancela una consulta, incluso si todavía está entrando al sidecar.
func (c *Client) CancelLinkPreview(id string) { c.previewRequests.stop(id) }

func (c *Client) BeginLinkPreview(raw, requestID string, done func(any, error)) {
	generation := c.linkPreviews.Generation()
	ctx, finish, ok := c.startOperation()
	if !ok {
		done(nil, errors.New("operation unavailable"))
		return
	}
	ctx, stop := c.previewRequests.begin(ctx, requestID)
	go func() {
		defer finish()
		defer stop()
		fetch := c.fetchLinkPreview
		if fetch == nil {
			fetch = linkpreview.New(linkpreview.Options{}).Fetch
		}
		p, err := fetch(ctx, raw)
		if err != nil || p == nil {
			done(map[string]any{"preview": nil}, err)
			return
		}
		if err := ctx.Err(); err != nil {
			done(nil, err)
			return
		}
		token, ok := c.linkPreviews.PutCurrent(ctx, generation, *p)
		if !ok {
			done(nil, errors.New("operation unavailable"))
			return
		}
		var thumb any
		if len(p.Thumb) > 0 {
			thumb = "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(p.Thumb)
		}
		done(map[string]any{"preview": map[string]any{"token": token, "url": p.URL, "domain": p.Domain, "title": p.Title, "description": p.Description, "thumb": thumb, "width": p.Width, "height": p.Height}}, nil)
	}()
}
