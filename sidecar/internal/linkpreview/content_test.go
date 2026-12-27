package linkpreview_test

import (
	"bytes"
	"encoding/binary"
	"hash/crc32"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"net/http"
	"strings"
	"testing"
	"unicode/utf8"

	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/store"
)

func TestOpenGraphWinsOverTwitterAndTitle(t *testing.T) {
	f := newFakeWeb(t, page(`<title>Etiqueta</title><meta name="description" content="Meta">`+
		`<meta name="twitter:title" content="Pájaro"><meta name="twitter:description" content="Trino">`+
		og("title", "Grafo abierto")+og("description", "Descripción OG")))
	p := mustPreview(t, f, "http://site.test/nota?id=1")
	if p.Title != "Grafo abierto" || p.Description != "Descripción OG" ||
		p.URL != "http://site.test/nota?id=1" || p.Domain != "site.test" || p.Thumb != nil {
		t.Fatalf("preview=%+v", p)
	}
}

func TestTwitterThenTitleAndMetaDescriptionAreFallbacks(t *testing.T) {
	cases := []struct{ name, head, title, description string }{
		{"twitter", `<title>Etiqueta</title><meta name="twitter:title" content="Pájaro"><meta name="twitter:description" content="Trino">`, "Pájaro", "Trino"},
		{"title", `<title>  Solo
			título </title><meta name="description" content="Meta">`, "Solo título", "Meta"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p := mustPreview(t, newFakeWeb(t, page(c.head)), "http://site.test/")
			if p.Title != c.title || p.Description != c.description {
				t.Fatalf("preview=%+v", p)
			}
		})
	}
}

func TestPagesWithoutDataHaveNoPreview(t *testing.T) {
	handlers := map[string]http.HandlerFunc{
		"sin título": page(`<meta name="description" content="sola">`),
		"no encontrada": func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "text/html")
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte("<title>404</title>"))
		},
		"error del servidor": func(w http.ResponseWriter, _ *http.Request) {
			http.Error(w, "<title>500</title>", http.StatusInternalServerError)
		},
		"no es HTML": func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/octet-stream")
			_, _ = w.Write([]byte("<title>Binario</title>"))
		},
		"meta en comentario y script": page(`<!-- <title>Comentado</title> --><script>var s='<meta property="og:title" content="Guion">'</script>`),
	}
	for name, handler := range handlers {
		t.Run(name, func(t *testing.T) {
			f := newFakeWeb(t, handler)
			if p, _ := f.fetch("http://site.test/"); p != nil {
				t.Fatalf("preview=%+v", p)
			}
			if len(f.seen()) != 1 {
				t.Fatalf("peticiones=%d", len(f.seen()))
			}
		})
	}
}

func TestNonUTF8CharsetsAreDecoded(t *testing.T) {
	cases := []struct{ name, contentType, head, want string }{
		{"cabecera latin1", "text/html; charset=ISO-8859-1", "<title>Cami\xf3n a\xf1ejo</title>", "Camión añejo"},
		{"meta charset", "text/html", "<meta charset=\"windows-1252\"><title>\x93Se\xf1al\x94</title>", "“Señal”"},
		{"http-equiv", "text/html", "<meta http-equiv=\"Content-Type\" content=\"text/html; charset=iso-8859-1\"><title>Ni\xf1o</title>", "Niño"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := newFakeWeb(t, func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", c.contentType)
				_, _ = w.Write([]byte("<html><head>" + c.head + "</head></html>"))
			})
			if p := mustPreview(t, f, "http://site.test/"); p.Title != c.want {
				t.Fatalf("título=%q, want %q", p.Title, c.want)
			}
		})
	}
}

func TestHostileTextIsCleanedAndClipped(t *testing.T) {
	head := og("title", "Ban\u202eco\u200b &#x202E;seguro\x00\n\tfalso "+strings.Repeat("x", 5000)) +
		og("description", "&lt;script&gt;alert(1)&lt;/script&gt; \xff\xfe "+strings.Repeat("y", 5000))
	p := mustPreview(t, newFakeWeb(t, page(head)), "http://site.test/")
	for _, value := range []string{p.Title, p.Description} {
		if !utf8.ValidString(value) || strings.ContainsAny(value, "\u202e\u200b\x00\n\t\ufffd") {
			t.Errorf("texto sin limpiar: %q", value)
		}
	}
	if !strings.HasPrefix(p.Title, "Banco seguro falso x") || utf8.RuneCountInString(p.Title) > store.MaxLinkTitleRunes {
		t.Errorf("título=%q", p.Title)
	}
	// Es texto plano: la interfaz lo escapa; no se interpreta ni se recorta como HTML.
	if !strings.HasPrefix(p.Description, "<script>alert(1)</script>") || utf8.RuneCountInString(p.Description) > store.MaxLinkDescriptionRunes {
		t.Errorf("descripción=%q", p.Description)
	}
}

func TestInternationalDomainIsShownAsPunycode(t *testing.T) {
	f := newFakeWeb(t, page(og("title", "IDN")))
	f.hosts["xn--mnchen-3ya.test"] = []string{publicIP}
	f.hosts["münchen.test"] = []string{publicIP}
	if p := mustPreview(t, f, "http://münchen.test/"); p.Domain != "xn--mnchen-3ya.test" || p.URL != "http://münchen.test/" {
		t.Fatalf("preview=%+v", p)
	}
}

func TestHTMLBeyondOneMiBIsNotRead(t *testing.T) {
	f := newFakeWeb(t, func(w http.ResponseWriter, _ *http.Request) {
		html(w, "<!--"+strings.Repeat("a", 2<<20)+"-->"+og("title", "Demasiado lejos"))
	})
	if p, _ := f.fetch("http://site.test/"); p != nil {
		t.Fatalf("leyó más de 1 MiB: %q", p.Title)
	}
}

func TestEndlessHTMLEndsAtTheLimit(t *testing.T) {
	sent := make(chan int, 1)
	f := newFakeWeb(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		chunk := []byte("<!--" + strings.Repeat("a", 32<<10) + "-->")
		total := 0
		for total < 64<<20 && r.Context().Err() == nil {
			n, err := w.Write(chunk)
			total += n
			if err != nil {
				break
			}
		}
		sent <- total
	})
	if p, _ := f.fetch("http://site.test/"); p != nil {
		t.Fatalf("preview=%+v", p)
	}
	if total := <-sent; total >= 32<<20 {
		t.Fatalf("se aceptaron %d bytes", total)
	}
}

func testPNG(t *testing.T, width, height int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	for x := 0; x < width; x++ {
		img.Set(x, height/2, color.RGBA{R: 200, A: 255})
	}
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

// hugePNG declara 30000x30000 píxeles con solo la cabecera (bomba de descompresión).
func hugePNG() []byte {
	ihdr := []byte("IHDR\x00\x00\x00\x00\x00\x00\x00\x00\x08\x02\x00\x00\x00")
	binary.BigEndian.PutUint32(ihdr[4:], 30000)
	binary.BigEndian.PutUint32(ihdr[8:], 30000)
	out := append([]byte("\x89PNG\r\n\x1a\n\x00\x00\x00\x0d"), ihdr...)
	return binary.BigEndian.AppendUint32(out, crc32.ChecksumIEEE(ihdr))
}

func withImage(imageURL string, body []byte) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/img.png" {
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(body)
			return
		}
		html(w, og("title", "Con imagen")+og("image", imageURL))
	}
}

func TestImageBecomesAJPEGThumbnail(t *testing.T) {
	body := testPNG(t, 800, 400)
	for _, imageURL := range []string{"/img.png", "http://cdn.test/img.png"} {
		p := mustPreview(t, newFakeWeb(t, withImage(imageURL, body)), "http://site.test/a/b")
		if _, err := jpeg.DecodeConfig(bytes.NewReader(p.Thumb)); err != nil {
			t.Fatalf("%s: la miniatura no es JPEG: %v", imageURL, err)
		}
		// El envío reutiliza el mismo filtro que la tarjeta recibida.
		if media.Thumbnail(p.Thumb) == nil || p.Width <= 0 || p.Width != 2*p.Height {
			t.Fatalf("%s: %d bytes, %dx%d", imageURL, len(p.Thumb), p.Width, p.Height)
		}
	}
}

func TestBadImagesAreDroppedButTheTextStays(t *testing.T) {
	oversized := append(testPNG(t, 800, 400), make([]byte, 5<<20)...)
	for name, body := range map[string][]byte{
		"más de 5 MiB":        oversized,
		"dimensiones enormes": hugePNG(),
		"no es imagen":        []byte("<svg xmlns='http://www.w3.org/2000/svg'/>"),
		"vacía":               {},
	} {
		t.Run(name, func(t *testing.T) {
			p := mustPreview(t, newFakeWeb(t, withImage("/img.png", body)), "http://site.test/")
			if p.Title != "Con imagen" || p.Thumb != nil || p.Width != 0 || p.Height != 0 {
				t.Fatalf("título=%q miniatura=%d %dx%d", p.Title, len(p.Thumb), p.Width, p.Height)
			}
		})
	}
}

func TestForbiddenImageTargetsAreNotFetched(t *testing.T) {
	for _, imageURL := range []string{
		"http://127.0.0.1/img.png", "http://169.254.169.254/img.png", "http://evil.test/img.png",
		"http://cdn.test:8080/img.png", "http://user:pass@cdn.test/img.png",
		"file:///etc/hosts", "data:image/png;base64,AAAA", "javascript:alert(1)",
	} {
		f := newFakeWeb(t, withImage(imageURL, testPNG(t, 800, 400)))
		f.hosts["evil.test"] = []string{"10.1.1.1"}
		p := mustPreview(t, f, "http://site.test/")
		if p.Thumb != nil || len(f.seen()) != 1 {
			t.Errorf("%s: miniatura=%d peticiones=%d", imageURL, len(p.Thumb), len(f.seen()))
		}
	}
}

func TestImageRedirectToPrivateIsNotFollowed(t *testing.T) {
	f := newFakeWeb(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/img.png" {
			http.Redirect(w, r, "http://192.168.0.1/secret.png", http.StatusFound)
			return
		}
		html(w, og("title", "Con imagen")+og("image", "/img.png"))
	})
	p := mustPreview(t, f, "http://site.test/")
	if p.Thumb != nil || len(f.seen()) != 2 {
		t.Fatalf("miniatura=%d peticiones=%d", len(p.Thumb), len(f.seen()))
	}
}
