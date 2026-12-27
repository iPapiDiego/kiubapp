package vcard

import (
	"strings"
	"testing"
)

func TestParseIOSGroupedAndBareNumbers(t *testing.T) {
	raw := "begin:vcard   \r\nVERSION:3.0\r\nFN:Ana\r\nitem1.TEL;waid=34600111222:34600111222\r\nitem2.TEL;waid=5215512345678:+52 55 1234 5678\r\nitem3.TEL;type=CELL:555 000 1111\r\nEND:VCARD   "
	card, ok := Parse(raw)
	if !ok {
		t.Fatal("vCard de iOS rechazada")
	}
	if card.Name != "Ana" || len(card.Phones) != 2 {
		t.Fatalf("tarjeta iOS: %+v", card)
	}
	if card.Phones[0].Number != "+34600111222" || card.Phones[0].WaID != "34600111222" {
		t.Fatalf("número sin + con waid: %+v", card.Phones[0])
	}
	if card.Phones[1].Number != "+52 55 1234 5678" || card.Phones[1].WaID != "5215512345678" {
		t.Fatalf("número con +: %+v", card.Phones[1])
	}
}

func TestParseIOSGroupedRespectsLimits(t *testing.T) {
	var b strings.Builder
	b.WriteString("BEGIN:VCARD\nVERSION:3.0\nFN:Sin límites\n")
	for i := 0; i < 20; i++ {
		b.WriteString("item")
		b.WriteByte(byte('a' + i%26))
		b.WriteString(".TEL;waid=34600111222:34600111222\n")
	}
	b.WriteString("END:VCARD")
	card, ok := Parse(b.String())
	if !ok || len(card.Phones) != MaxPhones {
		t.Fatalf("tope de teléfonos: %+v %v", card, ok)
	}
	if card, ok := Parse("BEGIN:VCARD\nVERSION:3.0\nFN:X\nitem1.TEL;waid=12ab:34600111222\nEND:VCARD"); !ok || len(card.Phones) != 0 {
		t.Fatalf("waid inválido conservado: %+v %v", card, ok)
	}
}
