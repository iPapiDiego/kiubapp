package linkpreview_test

import (
	"context"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"whatsapp-app/sidecar/internal/linkpreview"
)

func TestPublicIPRejectsEverythingThatIsNotPublic(t *testing.T) {
	blocked := []string{
		"127.0.0.1", "127.255.255.254", "::1", // loopback
		"10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", // privadas
		"169.254.0.1", "169.254.169.254", "fe80::1", // link-local y metadatos
		"100.64.0.1", "100.127.255.255", // CGNAT
		"224.0.0.1", "239.255.255.250", "ff02::1", "ff05::2", // multicast
		"fc00::1", "fd00:ec2::254", // ULA
		"::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:169.254.169.254", "::ffff:100.64.0.1", // mapeadas
		"0.0.0.0", "0.1.2.3", "::", "::ffff:0.0.0.0",
		"255.255.255.255", "240.0.0.1",
		"192.0.2.1", "198.18.0.1", "2001:db8::1", // documentación y pruebas
		"64:ff9b::a00:1", // NAT64 hacia 10.0.0.1
	}
	for _, raw := range blocked {
		if linkpreview.PublicIP(netip.MustParseAddr(raw)) {
			t.Errorf("PublicIP(%s) = true", raw)
		}
	}
	if linkpreview.PublicIP(netip.Addr{}) {
		t.Error("PublicIP de una dirección vacía = true")
	}
}

func TestPublicIPAcceptsPublicAddresses(t *testing.T) {
	for _, raw := range []string{publicIP, "8.8.8.8", "1.1.1.1", "100.128.0.1", "172.32.0.1", "2606:4700:4700::1111"} {
		if !linkpreview.PublicIP(netip.MustParseAddr(raw)) {
			t.Errorf("PublicIP(%s) = false", raw)
		}
	}
}

func TestNameResolvingToPrivateAddressIsNeverDialed(t *testing.T) {
	cases := map[string][]string{
		"privada":   {"10.0.0.5"},
		"loopback":  {"127.0.0.1"},
		"metadatos": {"169.254.169.254"},
		"mapeada":   {"::ffff:192.168.0.1"},
		"ula":       {"fd12::1"},
	}
	for name, addrs := range cases {
		t.Run(name, func(t *testing.T) {
			f := newFakeWeb(t, page(og("title", "Interno")))
			f.hosts["evil.test"] = addrs
			p, err := f.fetch("http://evil.test/")
			if err == nil || p != nil || len(f.dials()) != 0 {
				t.Fatalf("preview=%v err=%v dials=%v", p, err, f.dials())
			}
		})
	}
}

func TestMixedAnswerNeverDialsThePrivateAddress(t *testing.T) {
	f := newFakeWeb(t, page(og("title", "Mixto")))
	f.hosts["mixed.test"] = []string{"10.0.0.5", publicIP}
	// Se admite rechazar o usar solo la pública; fakeWeb.record vigila el destino.
	_, _ = f.fetch("http://mixed.test/")
}

func TestForbiddenLiteralHostsAreNeverDialed(t *testing.T) {
	for _, url := range []string{
		"http://127.0.0.1/", "http://[::1]/", "http://169.254.169.254/latest/meta-data/",
		"http://10.0.0.1/", "http://[::ffff:10.0.0.1]/", "http://[fd00::1]/", "http://0.0.0.0/",
		"http://2130706433/", "http://0x7f.0.0.1/", "http://127.1/", "http://localhost/",
	} {
		f := newFakeWeb(t, page(og("title", "Interno")))
		f.hosts["localhost"] = []string{"127.0.0.1"}
		p, err := f.fetch(url)
		if err == nil || p != nil || len(f.dials()) != 0 {
			t.Errorf("%s: preview=%v err=%v dials=%v", url, p, err, f.dials())
		}
	}
}

func TestDNSChangeBetweenResolveAndConnectCannotReachPrivate(t *testing.T) {
	f := newFakeWeb(t, page(og("title", "Público")))
	calls := 0
	rebind := func(context.Context, string) ([]netip.Addr, error) {
		calls++
		if calls == 1 {
			return []netip.Addr{netip.MustParseAddr(publicIP)}, nil
		}
		return []netip.Addr{netip.MustParseAddr("127.0.0.1")}, nil
	}
	fetcher := linkpreview.New(linkpreview.Options{Resolve: rebind, Dial: f.dial})
	// fakeWeb.record exige que cada destino sea la IP pública ya validada.
	_, _ = fetcher.Fetch(context.Background(), "http://rebind.test/")
	if dials := f.dials(); len(dials) == 0 || dials[0] != publicIP+":80" {
		t.Fatalf("dials=%v", dials)
	}
}

func TestPortsFollowTheScheme(t *testing.T) {
	for url, want := range map[string]string{
		"http://site.test/":     publicIP + ":80",
		"http://site.test:80/":  publicIP + ":80",
		"https://site.test/":    publicIP + ":443",
		"https://site.test:443": publicIP + ":443",
	} {
		f := newFakeWeb(t, page(""))
		got := ""
		refuse := func(_ context.Context, _, addr string) (net.Conn, error) {
			got = addr
			return nil, errors.New("refused")
		}
		_, err := linkpreview.New(linkpreview.Options{Resolve: f.resolve, Dial: refuse}).Fetch(context.Background(), url)
		if err == nil || got != want {
			t.Errorf("%s: dial %q, want %q (err %v)", url, got, want, err)
		}
	}
}

func TestForbiddenPortsSchemesAndCredentials(t *testing.T) {
	for _, url := range []string{
		"http://site.test:8080/", "http://site.test:22/", "https://site.test:8443/", "http://site.test:0/",
		"ftp://site.test/", "file:///etc/hosts", "javascript:alert(1)", "data:text/html,hola",
		"gopher://site.test/", "ws://site.test/", "site.test", "//site.test/", "", "http://",
		"http://user:pass@site.test/", "http://user@site.test/", "https://:pass@site.test/",
	} {
		f := newFakeWeb(t, page(og("title", "No")))
		p, err := f.fetch(url)
		if err == nil || p != nil || len(f.dials()) != 0 {
			t.Errorf("%q: preview=%v err=%v dials=%v", url, p, err, f.dials())
		}
	}
}

// redirects responde /0 → /1 → … → /n y sirve la página en /n.
func redirects(n int) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		step := len(strings.TrimPrefix(r.URL.Path, "/"))
		if step < n {
			http.SetCookie(w, &http.Cookie{Name: "track", Value: "1"})
			http.Redirect(w, r, "/"+strings.Repeat("a", step+1), http.StatusFound)
			return
		}
		html(w, og("title", "Destino"))
	}
}

func TestFollowsThreeRedirectsWithoutCookiesNorReferer(t *testing.T) {
	f := newFakeWeb(t, redirects(3))
	p := mustPreview(t, f, "http://site.test/")
	if p.Title != "Destino" || p.URL != "http://site.test/" || p.Domain != "site.test" {
		t.Fatalf("preview=%+v (URL y dominio son los del enlace escrito)", p)
	}
	requests := f.seen()
	if len(requests) != 4 || len(f.dials()) < 1 {
		t.Fatalf("peticiones=%d dials=%v", len(requests), f.dials())
	}
	for _, r := range requests {
		for _, header := range []string{"Cookie", "Referer", "Authorization", "Proxy-Authorization"} {
			if r.Header.Get(header) != "" {
				t.Errorf("%s enviado: %q", header, r.Header.Get(header))
			}
		}
		if r.Host != "site.test" {
			t.Errorf("Host = %q", r.Host)
		}
	}
}

func TestMoreThanThreeRedirectsFail(t *testing.T) {
	f := newFakeWeb(t, redirects(4))
	p, err := f.fetch("http://site.test/")
	if err == nil || p != nil || len(f.seen()) > 4 {
		t.Fatalf("preview=%v err=%v peticiones=%d", p, err, len(f.seen()))
	}
}

func TestRedirectToForbiddenTargetIsNotFollowed(t *testing.T) {
	for _, target := range []string{
		"http://127.0.0.1/", "http://[::1]/", "http://169.254.169.254/", "http://evil.test/",
		"http://site.test:8080/", "ftp://site.test/", "file:///etc/hosts", "http://user:pass@site.test/x",
		"//10.0.0.1/",
	} {
		f := newFakeWeb(t, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Location", target)
			w.WriteHeader(http.StatusFound)
		})
		f.hosts["evil.test"] = []string{"192.168.0.10"}
		p, err := f.fetch("http://site.test/")
		if err == nil || p != nil || len(f.seen()) != 1 {
			t.Errorf("%s: preview=%v err=%v peticiones=%d", target, p, err, len(f.seen()))
		}
	}
}

func TestEnvironmentProxyIsIgnored(t *testing.T) {
	for _, name := range []string{"HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY"} {
		t.Setenv(name, "http://proxy.test:3128")
	}
	f := newFakeWeb(t, page(og("title", "Directo")))
	mustPreview(t, f, "http://site.test/")
	if dials := f.dials(); len(dials) != 1 || dials[0] != publicIP+":80" {
		t.Fatalf("dials=%v", dials)
	}
}

func TestUntrustedCertificateIsRejected(t *testing.T) {
	secure := httptest.NewUnstartedServer(page(og("title", "Suplantado")))
	secure.Config.ErrorLog = log.New(io.Discard, "", 0)
	secure.StartTLS()
	t.Cleanup(secure.Close)
	f := newFakeWeb(t, page(""))
	dial := func(ctx context.Context, network, _ string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, network, secure.Listener.Addr().String())
	}
	p, err := linkpreview.New(linkpreview.Options{Resolve: f.resolve, Dial: dial}).Fetch(context.Background(), "https://site.test/")
	if err == nil || p != nil {
		t.Fatalf("preview=%v err=%v", p, err)
	}
}

// hang no responde hasta que el cliente corta.
func hang(_ http.ResponseWriter, r *http.Request) { <-r.Context().Done() }

func TestTimeoutCoversTheWholeFetch(t *testing.T) {
	blockedResolve := func(ctx context.Context, _ string) ([]netip.Addr, error) {
		<-ctx.Done()
		return nil, ctx.Err()
	}
	blockedDial := func(ctx context.Context, _, _ string) (net.Conn, error) {
		<-ctx.Done()
		return nil, ctx.Err()
	}
	f := newFakeWeb(t, hang)
	body := newFakeWeb(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte("<html><head>"))
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	})
	for name, options := range map[string]linkpreview.Options{
		"resolver":  {Resolve: blockedResolve, Dial: f.dial},
		"conectar":  {Resolve: f.resolve, Dial: blockedDial},
		"cabeceras": {Resolve: f.resolve, Dial: f.dial},
		"cuerpo":    {Resolve: body.resolve, Dial: body.dial},
	} {
		t.Run(name, func(t *testing.T) {
			options.Timeout = 200 * time.Millisecond
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			p, err := linkpreview.New(options).Fetch(ctx, "http://site.test/")
			if ctx.Err() != nil {
				t.Fatal("no respetó Options.Timeout")
			}
			// Con el cuerpo cortado se admite error o ninguna vista, nunca datos.
			if p != nil || (err == nil && name != "cuerpo") {
				t.Fatalf("preview=%v err=%v", p, err)
			}
		})
	}
}

func TestDefaultTimeoutIsFiveSeconds(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		release := make(chan struct{})
		resolve := func(context.Context, string) ([]netip.Addr, error) {
			<-release // no responde: el plazo lo pone Fetch
			return nil, errors.New("stop")
		}
		start := time.Now() // reloj falso de synctest
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		defer cancel()
		_, err := linkpreview.New(linkpreview.Options{Resolve: resolve}).Fetch(ctx, "http://site.test/")
		if elapsed := time.Since(start); err == nil || elapsed != 5*time.Second {
			t.Errorf("plazo=%v err=%v", elapsed, err)
		}
		close(release)
		synctest.Wait()
	})
}

func TestCancelledContextStopsTheFetch(t *testing.T) {
	f := newFakeWeb(t, page(og("title", "No")))
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	p, err := f.fetcher().Fetch(ctx, "http://site.test/")
	if err == nil || p != nil || len(f.seen()) != 0 {
		t.Fatalf("preview=%v err=%v", p, err)
	}
}
