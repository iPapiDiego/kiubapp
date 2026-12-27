package linkpreview_test

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"sync"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/linkpreview"
)

const publicIP = "93.184.216.34"

// fakeWeb sustituye DNS y red: los nombres se resuelven con una tabla y cada
// conexión acaba en un servidor local, sea cual sea la IP pedida.
type fakeWeb struct {
	t        *testing.T
	server   *httptest.Server
	mu       sync.Mutex
	hosts    map[string][]string
	dialed   []string
	requests []*http.Request
}

func newFakeWeb(t *testing.T, handler http.HandlerFunc) *fakeWeb {
	t.Helper()
	f := &fakeWeb{t: t, hosts: map[string][]string{"site.test": {publicIP}, "cdn.test": {publicIP}}}
	f.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.requests = append(f.requests, r.Clone(context.Background()))
		f.mu.Unlock()
		handler(w, r)
	}))
	t.Cleanup(f.server.Close)
	return f
}

func (f *fakeWeb) resolve(_ context.Context, host string) ([]netip.Addr, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if ip, err := netip.ParseAddr(host); err == nil {
		return []netip.Addr{ip}, nil
	}
	list, ok := f.hosts[host]
	if !ok {
		return nil, errors.New("no such host")
	}
	out := make([]netip.Addr, 0, len(list))
	for _, raw := range list {
		out = append(out, netip.MustParseAddr(raw))
	}
	return out, nil
}

// record anota el destino y falla la prueba si no es una IP pública literal.
func (f *fakeWeb) record(addr string) {
	f.mu.Lock()
	f.dialed = append(f.dialed, addr)
	f.mu.Unlock()
	target, err := netip.ParseAddrPort(addr)
	if err != nil {
		f.t.Errorf("Dial debe recibir la IP ya comprobada, no un nombre: %q", addr)
		return
	}
	if !linkpreview.PublicIP(target.Addr()) {
		f.t.Errorf("conexión a una dirección no pública: %q", addr)
	}
}

func (f *fakeWeb) dial(ctx context.Context, network, addr string) (net.Conn, error) {
	f.record(addr)
	var d net.Dialer
	return d.DialContext(ctx, network, f.server.Listener.Addr().String())
}

func (f *fakeWeb) fetcher() *linkpreview.Fetcher {
	return linkpreview.New(linkpreview.Options{Resolve: f.resolve, Dial: f.dial, Timeout: 5 * time.Second})
}

func (f *fakeWeb) dials() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.dialed...)
}

func (f *fakeWeb) seen() []*http.Request {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]*http.Request(nil), f.requests...)
}

func (f *fakeWeb) fetch(url string) (*linkpreview.Preview, error) {
	return f.fetcher().Fetch(context.Background(), url)
}

func html(w http.ResponseWriter, head string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = w.Write([]byte("<!doctype html><html><head>" + head + "</head><body></body></html>"))
}

func page(head string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) { html(w, head) }
}

func og(property, content string) string {
	return `<meta property="og:` + property + `" content="` + strings.ReplaceAll(content, `"`, "&quot;") + `">`
}

func mustPreview(t *testing.T, f *fakeWeb, url string) *linkpreview.Preview {
	t.Helper()
	p, err := f.fetch(url)
	if err != nil || p == nil {
		t.Fatalf("sin vista previa de %s: %v", url, err)
	}
	return p
}
