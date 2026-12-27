package linkpreview_test

import (
	"fmt"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/google/uuid"
	"whatsapp-app/sidecar/internal/linkpreview"
)

func sample(n int) linkpreview.Preview {
	return linkpreview.Preview{URL: fmt.Sprintf("http://site.test/%d", n), Domain: "site.test", Title: fmt.Sprint("t", n)}
}

func textFor(n int) string { return "mira " + sample(n).URL + " hoy" }

func TestCacheReturnsThePreviewOnlyForItsURL(t *testing.T) {
	c := linkpreview.NewCache()
	token := c.Put(sample(1))
	if id, err := uuid.Parse(token); err != nil || id.String() != token {
		t.Fatalf("token no es un UUID canónico: %q", token)
	}
	if other := c.Put(sample(1)); other == token {
		t.Fatal("token repetido")
	}
	for _, text := range []string{textFor(1), sample(1).URL, "(" + sample(1).URL + ").", "ve a " + sample(1).URL + ", ya"} {
		if got, ok := c.Get(token, text); !ok || got.Title != "t1" || got.URL != sample(1).URL {
			t.Errorf("Get(%q) = %+v %v", text, got, ok)
		}
	}
	for _, text := range []string{"", "sin enlace", textFor(2), textFor(10), "http://evil.test/?u=" + sample(1).URL, sample(1).URL + ".evil.test"} {
		if _, ok := c.Get(token, text); ok {
			t.Errorf("Get(%q) aceptó una URL ausente", text)
		}
	}
	for _, bad := range []string{"", "no-es-uuid", uuid.NewString()} {
		if _, ok := c.Get(bad, textFor(1)); ok {
			t.Errorf("token desconocido %q aceptado", bad)
		}
	}
	// Un reintento puede volver a pedirla: leer no la consume.
	if _, ok := c.Get(token, textFor(1)); !ok {
		t.Fatal("Get consumió la entrada")
	}
}

func TestCacheExpiresAfterTenMinutes(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		c := linkpreview.NewCache()
		token := c.Put(sample(1))
		time.Sleep(10*time.Minute - time.Second) // reloj falso de synctest
		if _, ok := c.Get(token, textFor(1)); !ok {
			t.Fatal("caducó antes de tiempo")
		}
		time.Sleep(2 * time.Second)
		if _, ok := c.Get(token, textFor(1)); ok {
			t.Fatal("no caducó a los 10 minutos")
		}
	})
}

func TestCacheKeepsOnlyTheLast32(t *testing.T) {
	c := linkpreview.NewCache()
	var tokens []string
	for i := range 33 {
		tokens = append(tokens, c.Put(sample(i)))
	}
	if _, ok := c.Get(tokens[0], textFor(0)); ok {
		t.Fatal("la entrada más antigua sigue tras 33")
	}
	for i := 1; i < 33; i++ {
		if _, ok := c.Get(tokens[i], textFor(i)); !ok {
			t.Fatalf("falta la entrada %d", i)
		}
	}
}

func TestCacheClear(t *testing.T) {
	c := linkpreview.NewCache()
	token := c.Put(sample(1))
	c.Clear()
	if _, ok := c.Get(token, textFor(1)); ok {
		t.Fatal("Clear no borró")
	}
	fresh := c.Put(sample(2))
	if _, ok := c.Get(fresh, textFor(2)); !ok {
		t.Fatal("la caché no sirve tras Clear")
	}
}

func TestCacheIsSafeForConcurrentUse(t *testing.T) {
	c := linkpreview.NewCache()
	var wg sync.WaitGroup
	for i := range 20 {
		wg.Go(func() {
			token := c.Put(sample(i))
			c.Get(token, textFor(i))
			if i%7 == 0 {
				c.Clear()
			}
		})
	}
	wg.Wait()
}
