package store

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func clipPreview(s string) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) > 120 {
		r = r[:120]
	}
	return string(r)
}

func TestPreviewMessageUsesRichContentWithFallbackLabel(t *testing.T) {
	longQuestion := "  " + strings.Repeat("pregunta ", 30)
	longLocation := strings.Repeat("lugar ", 30)
	longContact := strings.Repeat("contacto ", 25)
	cases := []struct {
		name string
		msg  Message
		want string
	}{
		{"encuesta", Message{Kind: "poll", Poll: &Poll{Question: "¿Plan del sábado?"}}, "¿Plan del sábado?"},
		{"encuesta larga", Message{Kind: "poll", Poll: &Poll{Question: longQuestion}}, clipPreview(longQuestion)},
		{"encuesta sin pregunta", Message{Kind: "poll", Poll: &Poll{}}, "Encuesta"},
		{"encuesta antigua", Message{Kind: "poll"}, "Encuesta"},
		{"ubicación", Message{Kind: "location", Location: &Location{Name: "Mercado Central", Latitude: 1, Longitude: 2}}, "Mercado Central"},
		{"ubicación larga", Message{Kind: "location", Location: &Location{Name: longLocation, Latitude: 1, Longitude: 2}}, clipPreview(longLocation)},
		{"ubicación sin nombre", Message{Kind: "location", Location: &Location{Latitude: 1, Longitude: 2}}, "Ubicación"},
		{"ubicación antigua", Message{Kind: "location"}, "Ubicación"},
		{"contacto", Message{Kind: "contact", Contacts: []Contact{{Name: "Ana"}, {Name: "Luis"}}}, "Ana"},
		{"contacto largo", Message{Kind: "contact", Contacts: []Contact{{Name: longContact}}}, clipPreview(longContact)},
		{"contacto sin nombre", Message{Kind: "contact", Contacts: []Contact{{Name: ""}}}, "Contacto"},
		{"contacto antiguo", Message{Kind: "contact"}, "Contacto"},
		{"texto manda", Message{Kind: "poll", Text: stringPtr("hola"), Poll: &Poll{Question: "¿Plan?"}}, "hola"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := PreviewMessage(tc.msg); got != tc.want {
				t.Fatalf("PreviewMessage = %q, quería %q", got, tc.want)
			}
		})
	}
}

func stringPtr(s string) *string { return &s }

func TestSearchMessagesFindsPollLocationAndContact(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat := "123@s.whatsapp.net"
	longQuestion := strings.Repeat("a", 160) + " AGUACATE " + strings.Repeat("b", 160)
	msgs := []Message{
		{ID: "P1", ChatJID: chat, Kind: "poll", Timestamp: 10, Poll: &Poll{Question: longQuestion, Options: []PollOption{{Name: "Sí"}, {Name: "No"}}}},
		{ID: "L1", ChatJID: chat, Kind: "location", Timestamp: 20, Location: &Location{Latitude: 19.4, Longitude: -99.1, Name: "Mercado Central"}},
		{ID: "C1", ChatJID: chat, Kind: "contact", Timestamp: 30, Contacts: []Contact{{Name: "Doctor Pérez", Phones: []ContactPhone{}}}},
		{ID: "P2", ChatJID: chat, Kind: "poll", Timestamp: 40, Poll: &Poll{Question: "", Options: []PollOption{{Name: "A"}, {Name: "B"}}}},
	}
	for _, m := range msgs {
		if err := s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	search := func(query string) []SearchResult {
		t.Helper()
		page, err := s.SearchMessages(chat, query, 10, nil)
		if err != nil {
			t.Fatal(err)
		}
		return page.Results
	}
	got := search("aguacate")
	if len(got) != 1 || got[0].ID != "P1" || got[0].Kind != "poll" || !strings.Contains(got[0].Snippet, "AGUACATE") ||
		!strings.HasPrefix(got[0].Snippet, "…") || !strings.HasSuffix(got[0].Snippet, "…") || utf8.RuneCountInString(got[0].Snippet) > 122 {
		t.Fatalf("búsqueda de encuesta: %+v", got)
	}
	got = search("mercado")
	if len(got) != 1 || got[0].ID != "L1" || !strings.Contains(got[0].Snippet, "Mercado Central") {
		t.Fatalf("búsqueda de lugar: %+v", got)
	}
	got = search("perez")
	if len(got) != 1 || got[0].ID != "C1" || !strings.Contains(got[0].Snippet, "Doctor Pérez") {
		t.Fatalf("búsqueda de contacto: %+v", got)
	}
	got = search("encuesta")
	if len(got) != 1 || got[0].ID != "P2" || got[0].Snippet != "Encuesta" {
		t.Fatalf("búsqueda de encuesta sin pregunta: %+v", got)
	}
}

func TestResolveQuoteUsesRichPreview(t *testing.T) {
	cases := []struct {
		name   string
		stored Message
		empty  Quoted
		want   string
	}{
		{"encuesta", Message{Kind: "poll", Poll: &Poll{Question: "¿Plan?"}}, Quoted{}, "¿Plan?"},
		{"encuesta sin dato", Message{Kind: "poll"}, Quoted{}, "Encuesta"},
		{"lugar", Message{Kind: "location", Location: &Location{Name: "Parque"}}, Quoted{}, "Parque"},
		{"contacto", Message{Kind: "contact", Contacts: []Contact{{Name: "Lucía"}}}, Quoted{}, "Lucía"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			q := tc.empty
			ResolveQuote(&q, &tc.stored)
			if q.Preview != tc.want {
				t.Fatalf("cita = %q, quería %q", q.Preview, tc.want)
			}
		})
	}
}
