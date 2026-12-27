package sync

import (
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
)

func TestLiveQuotePreviewUsesRichContent(t *testing.T) {
	e := richEngine(t)
	contextWithQuote := func(quote *waE2E.Message) *waE2E.Message {
		return &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{
			Text: proto.String("respuesta"),
			ContextInfo: &waE2E.ContextInfo{
				StanzaID: proto.String("Q1"), Participant: proto.String("222@s.whatsapp.net"),
				RemoteJID: proto.String("123@g.us"), QuotedMessage: quote,
			},
		}}
	}
	card := &waE2E.ContactMessage{DisplayName: proto.String("Lucía"), Vcard: proto.String("BEGIN:VCARD\nVERSION:3.0\nFN:Lucía\nTEL;waid=34600111222:+34 600 111 222\nEND:VCARD")}
	cases := []struct {
		name  string
		quote *waE2E.Message
		want  string
	}{
		{"encuesta", testPollCreationMsg("¿Plan del finde?", "Sí", "No"), "¿Plan del finde?"},
		{"encuesta sin dato", &waE2E.Message{PollCreationMessageV3: &waE2E.PollCreationMessage{Options: []*waE2E.PollCreationMessage_Option{{OptionName: proto.String("Sí")}}}}, "Encuesta"},
		{"lugar", &waE2E.Message{LocationMessage: &waE2E.LocationMessage{DegreesLatitude: proto.Float64(1), DegreesLongitude: proto.Float64(2), Name: proto.String("Parque de la Paz")}}, "Parque de la Paz"},
		{"lugar sin nombre", &waE2E.Message{LocationMessage: &waE2E.LocationMessage{DegreesLatitude: proto.Float64(1), DegreesLongitude: proto.Float64(2)}}, "Ubicación"},
		{"contacto", &waE2E.Message{ContactMessage: card}, "Lucía"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			out := e.mapMessage(richInfo("R1"), contextWithQuote(tc.quote))
			if out.Quoted == nil || out.Quoted.Preview != tc.want {
				t.Fatalf("cita %q, quería %q", out.Quoted.Preview, tc.want)
			}
		})
	}
}
