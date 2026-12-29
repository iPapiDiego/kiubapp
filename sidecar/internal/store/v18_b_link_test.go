package store

import (
	"strings"
	"testing"
)

func TestCleanLinkTextNormalizesNFKCAndPreservesEmojiAndAccents(t *testing.T) {
	got := CleanLinkText("  ＹｏｕＴｕｂｅ  🎉  Canción\nñandú  ", MaxLinkTitleRunes)
	if got != "YouTube 🎉 Canción ñandú" {
		t.Fatalf("got=%q", got)
	}
}

func TestCleanLinkTextTrimsAfterNormalizing(t *testing.T) {
	// El ancho completo ocupa dos runas antes de normalizar; el límite se aplica después.
	raw := strings.Repeat("Ａ", 250)
	got := CleanLinkText(raw, MaxLinkTitleRunes)
	if got != strings.Repeat("A", MaxLinkTitleRunes) {
		t.Fatalf("len=%d got=%q", len([]rune(got)), got)
	}
}

func TestStoredLinkPreviewIsNormalizedOnReadWithoutTouchingDomain(t *testing.T) {
	raw := []byte(`{"id":"m1","chat_jid":"1@s.whatsapp.net","sender_jid":"","sender_name":"","from_me":false,"timestamp":1,"kind":"text","text":"https://example.com","caption":null,"media":null,"link":{"url":"https://example.com/ａ","domain":"ｅｘａｍｐｌｅ.com ","title":"Ｔíｔｕｌｏ 🎉","description":"Ｄ ｅ ｓ ｃ","has_thumb":false},"quoted":null,"reactions":[],"status":null,"edited":false,"starred":false}`)
	var m Message
	if err := unmarshalStoredMessage(raw, &m); err != nil {
		t.Fatal(err)
	}
	if m.Link == nil {
		t.Fatal("sin enlace")
	}
	if m.Link.Title != "Título 🎉" || m.Link.Description != "D e s c" {
		t.Fatalf("title=%q description=%q", m.Link.Title, m.Link.Description)
	}
	if m.Link.Domain != "ｅｘａｍｐｌｅ.com " {
		t.Fatalf("dominio cambiado: %q", m.Link.Domain)
	}
	if m.Link.URL != "https://example.com/ａ" {
		t.Fatalf("url cambiada: %q", m.Link.URL)
	}
}

func TestLinkPreviewClampNormalizesWithoutTrimmingDomain(t *testing.T) {
	l := &LinkPreview{URL: "https://example.com", Domain: " example.com ", Title: "Ｐｒｕｅｂａ", Description: "ñandú 😀"}
	m := Message{Link: l}
	m.Clamp()
	if l.Title != "Prueba" || l.Description != "ñandú 😀" {
		t.Fatalf("title=%q description=%q", l.Title, l.Description)
	}
	if l.Domain != " example.com " {
		t.Fatalf("dominio=%q", l.Domain)
	}
}
