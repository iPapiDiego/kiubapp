package linkpreview_test

import (
	"encoding/json"
	"os"
	"testing"

	"whatsapp-app/sidecar/internal/linkpreview"
)

// El mismo corpus lo lee firstLink (tests/unit/link-extraction.test.ts).
func TestCacheExtractsTheSameLinkAsTheComposer(t *testing.T) {
	raw, err := os.ReadFile("../../../tests/fixtures/link-extraction.json")
	if err != nil {
		t.Fatal(err)
	}
	var corpus []struct {
		Text string  `json:"text"`
		URL  *string `json:"url"`
	}
	if err := json.Unmarshal(raw, &corpus); err != nil || len(corpus) == 0 {
		t.Fatalf("corpus: %v", err)
	}
	accepts := func(url, text string) bool {
		c := linkpreview.NewCache()
		_, ok := c.Get(c.Put(linkpreview.Preview{URL: url}), text)
		return ok
	}
	for _, entry := range corpus {
		if entry.URL == nil {
			for _, url := range []string{"https://example.com", "http://example.com", "ftp://example.com/a", "https://"} {
				if url != "https://" && accepts(url, entry.Text) {
					t.Errorf("%q: aceptó %q sin haber enlace", entry.Text, url)
				}
			}
			continue
		}
		url := *entry.URL
		if !accepts(url, entry.Text) {
			t.Errorf("%q: no reconoce %q", entry.Text, url)
		}
		// Recortar de más tampoco vale: la tarjeta enlazaría otra página.
		if accepts(url[:len(url)-1], entry.Text) {
			t.Errorf("%q: aceptó la URL truncada %q", entry.Text, url[:len(url)-1])
		}
	}
}
