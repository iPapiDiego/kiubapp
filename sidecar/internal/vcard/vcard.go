// Package vcard builds and parses the small vCard subset used by contact cards.
package vcard

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	// MaxRawBytes limita cualquier vCard recibida antes de interpretarla.
	MaxRawBytes = 64 << 10
	// MaxNameRunes es el nombre visible máximo que se conserva.
	MaxNameRunes = 128
	// MaxPhones es el número máximo de teléfonos por tarjeta.
	MaxPhones = 5
)

// Phone es un teléfono de la tarjeta con su posible waid de WhatsApp.
type Phone struct {
	Number string `json:"number"`
	WaID   string `json:"wa_id"`
}

// Card es una tarjeta de contacto ya saneada; nunca contiene la vCard cruda.
type Card struct {
	Name   string  `json:"name"`
	Phones []Phone `json:"phones"`
}

// stripControls quita CR, LF y controles de un valor de una sola línea.
func stripControls(s string) string {
	var b strings.Builder
	for _, r := range s {
		if r == '\r' || r == '\n' || r == '\t' {
			continue
		}
		if unicode.IsControl(r) {
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

func escapeValue(s string) string {
	var b strings.Builder
	for _, r := range stripControls(s) {
		switch r {
		case '\\', ';', ',':
			b.WriteByte('\\')
		}
		b.WriteRune(r)
	}
	return b.String()
}

func unescapeValue(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+1 < len(s) {
			i++
			switch s[i] {
			case 'n', 'N':
				b.WriteByte(' ')
			default:
				b.WriteByte(s[i])
			}
			continue
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

func digitsOnly(s string) string {
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return ""
		}
	}
	return s
}

// validWaID acepta solo de 8 a 15 dígitos.
func validWaID(s string) bool { return len(s) >= 8 && len(s) <= 15 && digitsOnly(s) == s }

// validNumber acepta solo +, dígitos, espacios y paréntesis o guiones.
func validNumber(s string) bool {
	if len(s) < 2 || len(s) > 64 || s[0] != '+' {
		return false
	}
	return validNumberBody(s[1:])
}

// validBareNumber acepta el mismo cuerpo sin el + inicial (vCard de iOS).
func validBareNumber(s string) bool {
	if len(s) < 1 || len(s) > 63 {
		return false
	}
	return validNumberBody(s)
}

func validNumberBody(s string) bool {
	digits := 0
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case c >= '0' && c <= '9':
			digits++
		case c == ' ' || c == '(' || c == ')' || c == '-':
		default:
			return false
		}
	}
	return digits >= 5 && digits <= 20
}

// Build arma una vCard 3.0 mínima y escapada con el nombre y el número dados.
func Build(name, phoneDigits string) string {
	cleanName := ClipName(stripControls(name))
	digits := digitsOnly(strings.TrimSpace(phoneDigits))
	card := "BEGIN:VCARD\nVERSION:3.0\nFN:" + escapeValue(cleanName) + "\n"
	if digits != "" {
		card += "TEL;type=CELL;waid=" + digits + ":+" + digits + "\n"
	}
	return card + "END:VCARD"
}

// ClipName deja como máximo MaxNameRunes caracteres sin partir ninguno.
func ClipName(name string) string {
	if utf8.RuneCountInString(name) <= MaxNameRunes {
		return name
	}
	return string([]rune(name)[:MaxNameRunes])
}

// Parse interpreta una vCard recibida con límites estrictos y sin confiar en
// ella: tamaño, líneas plegadas, nombre y teléfonos acotados.
func Parse(raw string) (Card, bool) {
	var card Card
	if len(raw) == 0 || len(raw) > MaxRawBytes || !utf8.ValidString(raw) {
		return card, false
	}
	lines := unfold(raw)
	begin, end := false, false
	for _, line := range lines {
		marker := strings.TrimRight(line, " \t")
		if strings.EqualFold(marker, "BEGIN:VCARD") {
			begin = true
		} else if strings.EqualFold(marker, "END:VCARD") {
			end = true
		}
	}
	if !begin || !end {
		return card, false
	}
	hasName := false
	for _, line := range lines {
		colon := strings.IndexByte(line, ':')
		if colon <= 0 {
			continue
		}
		head, value := line[:colon], line[colon+1:]
		parts := strings.Split(head, ";")
		name := strings.ToUpper(parts[0])
		if dot := strings.LastIndexByte(name, '.'); dot >= 0 {
			name = name[dot+1:]
		}
		switch name {
		case "FN":
			if !hasName {
				card.Name = ClipName(stripControls(unescapeValue(value)))
				hasName = true
			}
		case "TEL":
			if len(card.Phones) >= MaxPhones {
				continue
			}
			number := strings.TrimSpace(unescapeValue(value))
			waid := ""
			for _, param := range parts[1:] {
				if eq := strings.IndexByte(param, '='); eq > 0 {
					key := strings.TrimSpace(param[:eq])
					candidate := strings.TrimSpace(param[eq+1:])
					if strings.EqualFold(key, "waid") && validWaID(candidate) {
						waid = candidate
					}
				}
			}
			var phone Phone
			switch {
			case validNumber(number):
				phone = Phone{Number: number, WaID: waid}
			case waid != "" && !strings.HasPrefix(number, "+") && validBareNumber(number):
				phone = Phone{Number: "+" + waid, WaID: waid}
			default:
				continue
			}
			card.Phones = append(card.Phones, phone)
		}
	}
	if !hasName {
		return Card{}, false
	}
	return card, true
}

// unfold separa líneas CR/LF y une las continuaciones que empiezan por espacio o tab.
func unfold(raw string) []string {
	raw = strings.ReplaceAll(raw, "\r\n", "\n")
	raw = strings.ReplaceAll(raw, "\r", "\n")
	physical := strings.Split(raw, "\n")
	out := make([]string, 0, len(physical))
	for _, line := range physical {
		if len(line) > 0 && (line[0] == ' ' || line[0] == '\t') && len(out) > 0 {
			out[len(out)-1] += line[1:]
			continue
		}
		out = append(out, line)
	}
	return out
}
