package linkpreview

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

var linkStart = regexp.MustCompile(`(?i)https?://`)

// linksInText usa el mismo corte y balance de delimitadores que firstLink.
func linksInText(text string) []string {
	var result []string
	endOfPrevious := 0
	for _, loc := range linkStart.FindAllStringIndex(text, -1) {
		if loc[0] < endOfPrevious {
			continue
		}
		end := loc[1]
		for end < len(text) {
			r, size := utf8.DecodeRuneInString(text[end:])
			if unicode.IsSpace(r) || r == '\uFEFF' || strings.ContainsRune(`<>"'`, r) {
				break
			}
			end += size
		}
		endOfPrevious = end
		candidate := text[loc[0]:end]
		var opens, closes [3]int
		for i := 0; i < len(candidate); i++ {
			switch candidate[i] {
			case '(':
				opens[0]++
			case '[':
				opens[1]++
			case '{':
				opens[2]++
			case ')':
				closes[0]++
			case ']':
				closes[1]++
			case '}':
				closes[2]++
			}
		}
		n := len(candidate)
		for n > 0 {
			last := candidate[n-1]
			if strings.ContainsRune(".,!?;:", rune(last)) {
				n--
				continue
			}
			index := -1
			switch last {
			case ')':
				index = 0
			case ']':
				index = 1
			case '}':
				index = 2
			}
			if index >= 0 && closes[index] > opens[index] {
				closes[index]--
				n--
				continue
			}
			break
		}
		candidate = candidate[:n]
		result = append(result, candidate)
	}
	return result
}
