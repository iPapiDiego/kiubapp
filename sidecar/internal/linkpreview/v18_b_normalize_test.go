package linkpreview_test

import (
	"net/http"
	"testing"
)

// C8: título y descripción se normalizan a NFKC al crear la tarjeta; el dominio no.
func TestNFKCTitleAndDescriptionKeepEmojiAndAccents(t *testing.T) {
	f := newFakeWeb(t, func(w http.ResponseWriter, _ *http.Request) {
		html(w, og("title", "ＹｏｕＴｕｂｅ 🎉 Canción")+og("description", "Ａｖｉｓｏ ñandú 😀"))
	})
	p := mustPreview(t, f, "http://site.test/")
	if p.Title != "YouTube 🎉 Canción" {
		t.Fatalf("título=%q", p.Title)
	}
	if p.Description != "Aviso ñandú 😀" {
		t.Fatalf("descripción=%q", p.Description)
	}
	if p.Domain != "site.test" {
		t.Fatalf("dominio=%q", p.Domain)
	}
}

// El dominio no se normaliza ni se recorta al crear la tarjeta (IDN a punycode como siempre).
func TestDomainKeepsPunycodeWithoutNFKC(t *testing.T) {
	f := newFakeWeb(t, page(og("title", "ＩＤＮ")))
	f.hosts["xn--mnchen-3ya.test"] = []string{publicIP}
	f.hosts["münchen.test"] = []string{publicIP}
	p := mustPreview(t, f, "http://münchen.test/")
	if p.Title != "IDN" || p.Domain != "xn--mnchen-3ya.test" {
		t.Fatalf("preview=%+v", p)
	}
}
