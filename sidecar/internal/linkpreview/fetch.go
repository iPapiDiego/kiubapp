// Package linkpreview obtiene metadatos públicos sin acceder a redes privadas.
package linkpreview

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"

	"golang.org/x/net/idna"
)

type Preview struct {
	URL, Domain, Title, Description string
	Thumb                           []byte
	Width, Height                   int
}
type Options struct {
	Resolve func(context.Context, string) ([]netip.Addr, error)
	Dial    func(context.Context, string, string) (net.Conn, error)
	Timeout time.Duration
}
type Fetcher struct{ options Options }

func New(o Options) *Fetcher {
	if o.Timeout <= 0 {
		o.Timeout = 5 * time.Second
	}
	if o.Resolve == nil {
		o.Resolve = func(ctx context.Context, host string) ([]netip.Addr, error) {
			return net.DefaultResolver.LookupNetIP(ctx, "ip", host)
		}
	}
	if o.Dial == nil {
		o.Dial = (&net.Dialer{}).DialContext
	}
	return &Fetcher{o}
}

var forbidden = func() []netip.Prefix {
	prefixes := []string{"0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.168.0.0/16", "192.88.99.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4", "::/128", "::1/128", "64:ff9b::/96", "100::/64", "2001:db8::/32", "2001::/23", "2002::/16", "3fff::/20", "fc00::/7", "fe80::/10", "ff00::/8"}
	out := make([]netip.Prefix, 0, len(prefixes))
	for _, s := range prefixes {
		out = append(out, netip.MustParsePrefix(s))
	}
	return out
}()

func PublicIP(ip netip.Addr) bool {
	if !ip.IsValid() {
		return false
	}
	ip = ip.Unmap()
	if ip.Is6() && !netip.MustParsePrefix("2000::/3").Contains(ip) {
		return false
	}
	if !ip.IsGlobalUnicast() {
		return false
	}
	for _, p := range forbidden {
		if p.Contains(ip) {
			return false
		}
	}
	return true
}
func validURL(raw string) (*url.URL, error) {
	if len(raw) == 0 || len(raw) > 2048 {
		return nil, errors.New("invalid URL")
	}
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.Hostname() == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return nil, errors.New("invalid URL")
	}
	if (u.Scheme == "http" && u.Port() != "" && u.Port() != "80") || (u.Scheme == "https" && u.Port() != "" && u.Port() != "443") {
		return nil, errors.New("invalid port")
	}
	return u, nil
}
func (f *Fetcher) request(ctx context.Context, raw string, limit int64, htmlBody bool) ([]byte, *url.URL, string, error) {
	if err := ctx.Err(); err != nil {
		return nil, nil, "", err
	}
	current, err := validURL(raw)
	if err != nil {
		return nil, nil, "", err
	}
	for redirects := 0; ; redirects++ {
		host := current.Hostname()
		if _, parseErr := netip.ParseAddr(host); parseErr != nil {
			var nameErr error
			host, nameErr = idna.Lookup.ToASCII(strings.ToLower(host))
			if nameErr != nil {
				return nil, nil, "", errors.New("invalid hostname")
			}
		}
		port := "80"
		if current.Scheme == "https" {
			port = "443"
		}
		// Resolver is invoked before Dial and bounded independently of net/http's dial context.
		type result struct {
			ips []netip.Addr
			err error
		}
		ch := make(chan result, 1)
		go func() { ips, e := f.options.Resolve(ctx, host); ch <- result{ips, e} }()
		var res result
		select {
		case res = <-ch:
		case <-ctx.Done():
			return nil, nil, "", ctx.Err()
		}
		if res.err != nil {
			return nil, nil, "", res.err
		}
		var ip netip.Addr
		for _, candidate := range res.ips {
			if PublicIP(candidate) {
				ip = candidate.Unmap()
				break
			}
		}
		if !ip.IsValid() {
			return nil, nil, "", errors.New("non-public address")
		}
		transport := &http.Transport{Proxy: nil, DisableKeepAlives: true, DialContext: func(_ context.Context, n, _ string) (net.Conn, error) {
			return f.options.Dial(ctx, n, net.JoinHostPort(ip.String(), port))
		}}
		client := &http.Client{Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		req, e := http.NewRequestWithContext(ctx, http.MethodGet, current.String(), nil)
		if e != nil {
			return nil, nil, "", e
		}
		req.Header.Set("User-Agent", "Mozilla/5.0")
		resp, e := client.Do(req)
		if e != nil {
			transport.CloseIdleConnections()
			return nil, nil, "", e
		}
		if resp.StatusCode >= 300 && resp.StatusCode < 400 && resp.Header.Get("Location") != "" {
			loc, e := resp.Location()
			resp.Body.Close()
			transport.CloseIdleConnections()
			if e != nil || redirects >= 3 {
				return nil, nil, "", errors.New("invalid redirect")
			}
			current, e = validURL(loc.String())
			if e != nil {
				return nil, nil, "", e
			}
			continue
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			resp.Body.Close()
			transport.CloseIdleConnections()
			return nil, current, "", nil
		}
		ct := resp.Header.Get("Content-Type")
		// Solo el HTML se analiza hasta el límite; las imágenes que lo superan
		// se descartan como antes.
		if htmlBody && strings.HasPrefix(strings.ToLower(ct), "text/html") {
			data, readErr := readHTML(resp.Body, limit)
			resp.Body.Close()
			transport.CloseIdleConnections()
			if readErr != nil {
				return nil, nil, "", readErr
			}
			return data, current, ct, nil
		}
		data, e := io.ReadAll(io.LimitReader(resp.Body, limit+1))
		resp.Body.Close()
		transport.CloseIdleConnections()
		if e != nil {
			return nil, nil, "", e
		}
		if int64(len(data)) > limit {
			return nil, current, ct, nil
		}
		return data, current, ct, nil
	}
}

// readHTML lee como mucho limit bytes y deja de pedir al servidor al cerrar </head>.
func readHTML(r io.Reader, limit int64) ([]byte, error) {
	if limit <= 0 {
		return nil, nil
	}
	out := make([]byte, 0, min(limit, 1<<20))
	buf := make([]byte, 32<<10)
	var tail []byte
	for int64(len(out)) < limit {
		want := len(buf)
		if rest := int(limit - int64(len(out))); rest < want {
			want = rest
		}
		n, err := r.Read(buf[:want])
		if n > 0 {
			start := len(out)
			out = append(out, buf[:n]...)
			window := make([]byte, 0, len(tail)+n)
			window = append(window, tail...)
			window = append(window, out[start:]...)
			if containsEndHead(window) {
				return out, nil
			}
			if len(window) > 6 {
				tail = append(tail[:0], window[len(window)-6:]...)
			} else {
				tail = append(tail[:0], window...)
			}
		}
		if err != nil {
			if errors.Is(err, io.EOF) {
				return out, nil
			}
			return nil, err
		}
	}
	return out, nil
}

// containsEndHead compara en ASCII sin mayúsculas/minúsculas.
func containsEndHead(b []byte) bool {
	const needle = "</head>"
	for i := 0; i+len(needle) <= len(b); i++ {
		if b[i] != '<' {
			continue
		}
		match := true
		for j := 1; j < len(needle); j++ {
			v := b[i+j]
			if v >= 'A' && v <= 'Z' {
				v += 'a' - 'A'
			}
			if v != needle[j] {
				match = false
				break
			}
		}
		if match {
			return true
		}
	}
	return false
}

var fetchSlots = make(chan struct{}, 2)

func (f *Fetcher) Fetch(parent context.Context, raw string) (*Preview, error) {
	ctx, cancel := context.WithTimeout(parent, f.options.Timeout)
	defer cancel()
	select {
	case fetchSlots <- struct{}{}:
		defer func() { <-fetchSlots }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	u, err := validURL(raw)
	if err != nil {
		return nil, err
	}
	domain, err := idna.Lookup.ToASCII(strings.ToLower(u.Hostname()))
	if err != nil {
		return nil, err
	}
	data, final, ct, err := f.request(ctx, raw, 1<<20, true)
	if err != nil {
		return nil, err
	}
	if data == nil || !strings.HasPrefix(strings.ToLower(ct), "text/html") {
		return nil, nil
	}
	title, description, imageURL := parseHTML(data, ct)
	if title == "" {
		return nil, nil
	}
	p := &Preview{URL: raw, Domain: domain, Title: title, Description: description}
	if imageURL != "" {
		if ref, e := url.Parse(imageURL); e == nil {
			target := final.ResolveReference(ref)
			if b, _, _, e := f.request(ctx, target.String(), 5<<20, false); e == nil && len(b) > 0 {
				p.Thumb, p.Width, p.Height = thumbnail(b)
			}
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return p, nil
}
