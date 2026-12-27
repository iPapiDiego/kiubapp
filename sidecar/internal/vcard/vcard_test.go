// RUTA FINAL: sidecar/internal/vcard/vcard_test.go
// Al colocar: copiar sin el sufijo .txt. Contrato en .pipeline/logs/v160-t3g-pruebas.md
package vcard

import (
	"strings"
	"testing"
)

func TestBuildNeutralisesLineBreaks(t *testing.T) {
	raw := Build("Ana\r\nTEL;waid=999:+999\nEND:VCARD", "5215512345678")
	if n := strings.Count(raw, "\nTEL"); n != 1 {
		t.Fatalf("un solo TEL, hay %d: %q", n, raw)
	}
	if strings.Count(raw, "\nEND:VCARD") != 1 {
		t.Fatalf("un solo END: %q", raw)
	}
	card, ok := Parse(raw)
	if !ok || len(card.Phones) != 1 || card.Phones[0].WaID != "5215512345678" {
		t.Fatalf("tarjeta: %+v %v", card, ok)
	}
}

func TestBuildParseRoundTripEscapes(t *testing.T) {
	name := `Pérez; José, "Pepe" \ Jr`
	card, ok := Parse(Build(name, "34600111222"))
	if !ok || card.Name != name || card.Phones[0].Number != "+34600111222" {
		t.Fatalf("%+v %v", card, ok)
	}
}

func TestParseBoundsHostileCards(t *testing.T) {
	for _, raw := range []string{"", "hola", "BEGIN:VCARD\n" + strings.Repeat("X:1\n", 100000) + "END:VCARD", "BEGIN:VCARD\nFN:" + strings.Repeat("a", 1<<20)} {
		if card, ok := Parse(raw); ok {
			t.Fatalf("debía rechazar %d bytes: %+v", len(raw), card)
		}
	}
	many := "BEGIN:VCARD\nVERSION:3.0\nFN:" + strings.Repeat("á", 500) + "\n" + strings.Repeat("TEL:+1 555 000 1111\n", 50) + "END:VCARD"
	card, ok := Parse(many)
	if !ok || len(card.Phones) > 5 || len([]rune(card.Name)) > 128 {
		t.Fatalf("sin límites: %d teléfonos, %d letras", len(card.Phones), len([]rune(card.Name)))
	}
}

func TestParseRejectsNonNumericPhonesAndWaID(t *testing.T) {
	card, ok := Parse("BEGIN:VCARD\nVERSION:3.0\nFN:A\nTEL;waid=12ab:javascript:alert(1)\nTEL;type=CELL;waid=34600111222:+34 600 11 12 22\nEND:VCARD")
	if !ok || len(card.Phones) != 1 || card.Phones[0].WaID != "34600111222" {
		t.Fatalf("%+v %v", card, ok)
	}
}
