package linkpreview_test

import (
	"net/http"
	"strings"
	"testing"
)

// C7: una página de 1,4 MB se analiza hasta el límite de 1 MiB y da tarjeta.
func TestHTMLOverOneMiBIsAnalyzedUpToTheLimit(t *testing.T) {
	f := newFakeWeb(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte("<!doctype html><html><head>" + og("title", "Video inventado") + og("description", "Descripción inventada") + "</head><body>"))
		chunk := []byte(strings.Repeat("a", 64<<10))
		for total := 0; total < 1400<<10; total += len(chunk) {
			_, _ = w.Write(chunk)
		}
		_, _ = w.Write([]byte("</body></html>"))
	})
	p := mustPreview(t, f, "http://site.test/video")
	if p.Title != "Video inventado" || p.Description != "Descripción inventada" {
		t.Fatalf("preview=%+v", p)
	}
}

// C7: el corte por el límite solo se analiza para text/html.
func TestNonHTMLOverOneMiBIsStillDiscarded(t *testing.T) {
	f := newFakeWeb(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/octet-stream")
		_, _ = w.Write([]byte("<title>No es HTML</title>"))
		_, _ = w.Write([]byte(strings.Repeat("b", 1400<<10)))
	})
	if p, _ := f.fetch("http://site.test/bin"); p != nil {
		t.Fatalf("preview=%+v", p)
	}
}

// C7: las imágenes que superan los 5 MiB se siguen descartando.
func TestStreamingImageOverFiveMiBIsStillDiscarded(t *testing.T) {
	f := newFakeWeb(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/img.png" {
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(testPNG(t, 800, 400))
			chunk := []byte(strings.Repeat("x", 64<<10))
			for total := 0; total < 6<<20; total += len(chunk) {
				_, _ = w.Write(chunk)
			}
			return
		}
		html(w, og("title", "Con imagen")+og("image", "/img.png"))
	})
	p := mustPreview(t, f, "http://site.test/")
	if p.Title != "Con imagen" || p.Thumb != nil || p.Width != 0 || p.Height != 0 {
		t.Fatalf("título=%q miniatura=%d %dx%d", p.Title, len(p.Thumb), p.Width, p.Height)
	}
}


