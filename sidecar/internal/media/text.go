package media

import (
	"bytes"
	"encoding/binary"
	"strings"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

// decodeText acepta UTF-16 con BOM, UTF-8 (con o sin BOM) y texto de un byte
// (Latin-1/Windows-1252). Rechaza NUL, controles binarios, documentos HTML,
// scripts (#!) y vacío; el HTML o <script> dentro de un texto normal sí vale.
func decodeText(b []byte) ([]byte, bool) {
	var text string
	switch {
	case len(b) >= 2 && ((b[0] == 0xFF && b[1] == 0xFE) || (b[0] == 0xFE && b[1] == 0xFF)):
		little := b[0] == 0xFF
		body := b[2:]
		if len(body) == 0 || len(body)%2 != 0 {
			return nil, false
		}
		units := make([]uint16, len(body)/2)
		for i := range units {
			if little {
				units[i] = binary.LittleEndian.Uint16(body[i*2:])
			} else {
				units[i] = binary.BigEndian.Uint16(body[i*2:])
			}
		}
		var sb strings.Builder
		for _, r := range utf16.Decode(units) {
			if !validTextRune(r) {
				return nil, false
			}
			sb.WriteRune(r)
		}
		text = sb.String()
	case utf8.Valid(bytes.TrimPrefix(b, []byte{0xEF, 0xBB, 0xBF})):
		var sb strings.Builder
		for _, r := range string(bytes.TrimPrefix(b, []byte{0xEF, 0xBB, 0xBF})) {
			if !validTextRune(r) {
				return nil, false
			}
			sb.WriteRune(r)
		}
		text = sb.String()
	default:
		// Latin-1/Windows-1252: cada byte es un carácter; 0x80–0x9F se aceptan
		// porque Windows-1252 coloca ahí €, comillas tipográficas y guiones.
		var sb strings.Builder
		for _, c := range b {
			if c < 0x80 && !validASCIIByte(c) {
				return nil, false
			}
			sb.WriteRune(rune(c))
		}
		text = sb.String()
	}
	if strings.TrimSpace(text) == "" {
		return nil, false
	}
	lower := strings.ToLower(text)
	if hasShebang(lower) || isHtmlDocument(lower) {
		return nil, false
	}
	return []byte(text), true
}

func hasShebang(lower string) bool {
	rest := strings.TrimLeftFunc(lower, func(r rune) bool {
		return unicode.IsSpace(r) || r == '\ufeff'
	})
	return strings.HasPrefix(rest, "#!")
}

// isHtmlDocument solo acepta como HTML lo que empieza por una etiqueta HTML
// tras espacios, BOM y comentarios HTML; un texto que lo menciona dentro no.
func isHtmlDocument(lower string) bool {
	rest := lower
	for {
		rest = strings.TrimLeftFunc(rest, func(r rune) bool {
			return unicode.IsSpace(r) || r == '\ufeff'
		})
		if strings.HasPrefix(rest, "<!--") {
			end := strings.Index(rest[4:], "-->")
			if end < 0 {
				return false
			}
			rest = rest[4+end+3:]
			continue
		}
		break
	}
	if strings.HasPrefix(rest, "<!doctype") {
		after := strings.TrimLeftFunc(rest[len("<!doctype"):], unicode.IsSpace)
		return strings.HasPrefix(after, "html")
	}
	return strings.HasPrefix(rest, "<html") || strings.HasPrefix(rest, "<script")
}

func validTextRune(r rune) bool {
	if r == 0 || r == 0x7F {
		return false
	}
	if r < 0x20 && r != '\t' && r != '\n' && r != '\r' && r != '\f' {
		return false
	}
	return true
}

func validASCIIByte(c byte) bool {
	if c == 0 || c == 0x7F {
		return false
	}
	if c < 0x20 && c != '\t' && c != '\n' && c != '\r' && c != '\f' {
		return false
	}
	return true
}

// isText mantiene el criterio de texto para .txt, .csv y .md.
func isText(b []byte) bool {
	_, ok := decodeText(b)
	return ok
}
