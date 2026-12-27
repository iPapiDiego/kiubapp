package vcard

import (
	"testing"
	"unicode/utf8"
)

func FuzzParse(f *testing.F) {
	f.Add(Build("Ana", "34600111222"))
	f.Add("BEGIN:VCARD\nVERSION:3.0\nFN:A\nTEL;type=CELL;waid=34600111222:+34 600 11 12 22\nEND:VCARD")
	f.Add("BEGIN:VCARD\nEND:VCARD")
	f.Add("")
	f.Fuzz(func(t *testing.T, raw string) {
		card, ok := Parse(raw)
		if !ok {
			return
		}
		if len(raw) > MaxRawBytes {
			t.Fatalf("aceptó %d bytes", len(raw))
		}
		if utf8.RuneCountInString(card.Name) > MaxNameRunes {
			t.Fatalf("nombre de %d runas", utf8.RuneCountInString(card.Name))
		}
		if len(card.Phones) > MaxPhones {
			t.Fatalf("quedaron %d teléfonos", len(card.Phones))
		}
		for _, phone := range card.Phones {
			if !validNumber(phone.Number) {
				t.Fatalf("número inválido: %q", phone.Number)
			}
			if phone.WaID != "" && !validWaID(phone.WaID) {
				t.Fatalf("waid inválido: %q", phone.WaID)
			}
		}
	})
}
