package store

import (
	"strings"
	"unicode"
)

// searchClusters keeps combining marks, emoji modifiers, ZWJ sequences and
// regional-indicator flags together when selecting snippet boundaries.
func searchClusters(text string) []string {
	runes := []rune(text)
	if len(runes) == 0 {
		return nil
	}
	start, regionalCount := 0, 0
	var clusters []string
	for i, r := range runes {
		regional := r >= 0x1f1e6 && r <= 0x1f1ff
		if i > 0 {
			previous := runes[i-1]
			extend := unicode.Is(unicode.M, r) || r == 0x200d || previous == 0x200d ||
				(r >= 0xfe00 && r <= 0xfe0f) || (r >= 0xe0100 && r <= 0xe01ef) ||
				(r >= 0x1f3fb && r <= 0x1f3ff) || (r >= 0xe0020 && r <= 0xe007f) ||
				(previous == '\r' && r == '\n') || (regional && regionalCount%2 == 1)
			if !extend {
				clusters = append(clusters, string(runes[start:i]))
				start = i
			}
		}
		if regional {
			regionalCount++
		} else {
			regionalCount = 0
		}
	}
	return append(clusters, string(runes[start:]))
}

// searchSnippet maps the folded match back onto the original text before
// choosing a roughly 120-character window and indicating omitted edges.
func searchSnippet(text, needle string) string {
	clusters := searchClusters(text)
	folded := foldSearch(text)
	match := strings.Index(folded, needle)
	if match < 0 || len(clusters) == 0 {
		return ""
	}
	first, last, offset := 0, 0, 0
	for i, cluster := range clusters {
		next := offset + len(foldSearch(cluster))
		if offset <= match && match < next {
			first = i
		}
		if next >= match+len(needle) && next > match {
			last = i + 1
			break
		}
		offset = next
	}
	if last < first {
		last = first
	}
	const width = 120
	start := first - max(0, (width-(last-first))/2)
	if start < 0 {
		start = 0
	}
	end := min(len(clusters), max(start+width, last))
	if end == len(clusters) {
		start = max(0, end-width)
	}
	result := strings.Join(clusters[start:end], "")
	if start > 0 {
		result = "…" + result
	}
	if end < len(clusters) {
		result += "…"
	}
	return result
}
