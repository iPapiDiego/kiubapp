package store

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestSearchSnippetShowsFoldedMatchAndPreservesEmoji(t *testing.T) {
	family := "👨‍👩‍👧‍👦"
	for _, tc := range []struct {
		name, text, query, shown string
		prefix, suffix           bool
	}{
		{"start", "Camión " + strings.Repeat("a", 160), "camion", "Camión", false, true},
		{"middle", strings.Repeat("a", 80) + family + " CAMIÓN " + strings.Repeat("b", 80), "camion", "CAMIÓN", true, true},
		{"end", strings.Repeat("a", 160) + " Straße", "STRASSE", "Straße", true, false},
		{"decomposed", strings.Repeat("x", 150) + " camio\u0301n", "camión", "camio\u0301n", true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			snippet := searchSnippet(tc.text, foldSearch(tc.query))
			if !utf8.ValidString(snippet) || !strings.Contains(snippet, tc.shown) {
				t.Fatalf("missing match in %q", snippet)
			}
			if strings.HasPrefix(snippet, "…") != tc.prefix || strings.HasSuffix(snippet, "…") != tc.suffix {
				t.Fatalf("incorrect ellipses: %q", snippet)
			}
			if strings.Contains(snippet, "👨") && !strings.Contains(snippet, family) {
				t.Fatalf("split emoji: %q", snippet)
			}
		})
	}
}

func TestSearchSnippetBoundaryDoesNotSplitEmoji(t *testing.T) {
	family, flag := "👨‍👩‍👧‍👦", "🇵🇪"
	text := strings.Repeat("x", 61) + family + flag + strings.Repeat("y", 59) + "camión" + strings.Repeat("z", 100)
	snippet := searchSnippet(text, foldSearch("camion"))
	if !strings.Contains(snippet, "camión") || (strings.Contains(snippet, "👨") && !strings.Contains(snippet, family)) || (strings.Contains(snippet, "🇵") && !strings.Contains(snippet, flag)) {
		t.Fatalf("split boundary: %q", snippet)
	}
}

func TestSearchClustersKeepsEmojiSequencesAndCombiningMarks(t *testing.T) {
	text := "a\u0301👨‍👩‍👧‍👦🇵🇪👍🏽1️⃣"
	clusters := searchClusters(text)
	want := []string{"a\u0301", "👨‍👩‍👧‍👦", "🇵🇪", "👍🏽", "1️⃣"}
	if len(clusters) != len(want) {
		t.Fatalf("clusters: %q", clusters)
	}
	for i := range want {
		if clusters[i] != want[i] {
			t.Fatalf("clusters: %q", clusters)
		}
	}
}

func TestSearchMessagesReturnsSnippetAroundCaptionMatch(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat, caption := "123@s.whatsapp.net", strings.Repeat("x", 200)+" CAMIÓN 🚌 "+strings.Repeat("y", 200)
	if err := s.PutMessage(Message{ID: "photo", ChatJID: chat, Kind: "image", Caption: &caption}); err != nil {
		t.Fatal(err)
	}
	page, err := s.SearchMessages(chat, "camion", 5, nil)
	if err != nil || len(page.Results) != 1 || !strings.Contains(page.Results[0].Snippet, "CAMIÓN") || !strings.HasPrefix(page.Results[0].Snippet, "…") || !strings.HasSuffix(page.Results[0].Snippet, "…") {
		t.Fatalf("search result: %+v %v", page, err)
	}
}
