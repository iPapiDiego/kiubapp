package sync

import (
	"strconv"
	"strings"
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"whatsapp-app/sidecar/internal/store"
)

func quoteFor(text string) *waE2E.ContextInfo {
	return &waE2E.ContextInfo{
		StanzaID:      proto.String("prev"),
		Participant:   proto.String("222@s.whatsapp.net"),
		QuotedMessage: &waE2E.Message{Conversation: proto.String(text)},
	}
}

func responseFixtures() []struct {
	name string
	msg  *waE2E.Message
	text string
} {
	quoted := quoteFor("¿Confirmas?")
	return []struct {
		name string
		msg  *waE2E.Message
		text string
	}{
		{"buttonsResponse", &waE2E.Message{ButtonsResponseMessage: &waE2E.ButtonsResponseMessage{
			SelectedButtonID: proto.String("btn_yes"),
			Response:         &waE2E.ButtonsResponseMessage_SelectedDisplayText{SelectedDisplayText: "Sí, confirmo"},
			ContextInfo:      quoted,
		}}, "Sí, confirmo"},
		{"buttonsResponseIdOnly", &waE2E.Message{ButtonsResponseMessage: &waE2E.ButtonsResponseMessage{
			SelectedButtonID: proto.String("btn_1"),
		}}, "Respuesta a botón"},
		{"listResponse", &waE2E.Message{ListResponseMessage: &waE2E.ListResponseMessage{
			Title: proto.String("Menú"), Description: proto.String("Elige una opción"),
			SingleSelectReply: &waE2E.ListResponseMessage_SingleSelectReply{SelectedRowID: proto.String("fila_2")},
			ContextInfo:       quoted,
		}}, "Menú"},
		{"templateButtonReply", &waE2E.Message{TemplateButtonReplyMessage: &waE2E.TemplateButtonReplyMessage{
			SelectedID: proto.String("tpl_1"), SelectedDisplayText: proto.String("Hablar con una persona"), ContextInfo: quoted,
		}}, "Hablar con una persona"},
		{"interactiveResponse", &waE2E.Message{InteractiveResponseMessage: &waE2E.InteractiveResponseMessage{
			Body: &waE2E.InteractiveResponseMessage_Body{Text: proto.String("Lunes a las 10:00")},
			InteractiveResponseMessage: &waE2E.InteractiveResponseMessage_NativeFlowResponseMessage_{
				NativeFlowResponseMessage: &waE2E.InteractiveResponseMessage_NativeFlowResponseMessage{Name: proto.String("address_message")},
			},
			ContextInfo: quoted,
		}}, "Lunes a las 10:00"},
	}
}

func assertStoredBothWays(t *testing.T, msg *waE2E.Message, check func(t *testing.T, m store.Message)) {
	t.Helper()
	t.Run("vivo", func(t *testing.T) {
		s, en, _ := v2Engine(t)
		v2In(en, v2Ana, v2Ana, "m1", v2At(10), msg)
		check(t, v2Msg(t, s, v2Ana, "m1"))
	})
	t.Run("historial", func(t *testing.T) {
		s, en, _ := v2Engine(t)
		en.Handle(v2History(v2Ana, v2Web("m1", v2At(10), msg)))
		check(t, v2Msg(t, s, v2Ana, "m1"))
	})
}

func TestInteractiveResponsesShowChosenTextAndQuote(t *testing.T) {
	for _, tc := range responseFixtures() {
		t.Run(tc.name, func(t *testing.T) {
			assertStoredBothWays(t, tc.msg, func(t *testing.T, m store.Message) {
				if m.Kind != "text" || m.Text == nil || !strings.Contains(*m.Text, tc.text) {
					t.Fatalf("mensaje = %+v", m)
				}
				if tc.name == "listResponse" && strings.Contains(*m.Text, "fila_2") {
					t.Fatalf("mostró el ID interno: %+v", m)
				}
				if m.Quoted == nil && tc.name != "buttonsResponseIdOnly" {
					t.Fatalf("falta la cita: %+v", m)
				}
			})
		})
	}
}

func TestBusinessMessagesShowHeaderBodyFooterAndOptions(t *testing.T) {
	cases := []struct {
		name string
		msg  *waE2E.Message
		want []string
	}{
		{"botones", &waE2E.Message{ButtonsMessage: &waE2E.ButtonsMessage{
			Header:      &waE2E.ButtonsMessage_Text{Text: "Cabecera"},
			ContentText: proto.String("Cuerpo <b>texto</b>"),
			FooterText:  proto.String("Pie"),
			Buttons: []*waE2E.ButtonsMessage_Button{
				{ButtonText: &waE2E.ButtonsMessage_Button_ButtonText{DisplayText: proto.String("Opción A")}},
				{ButtonText: &waE2E.ButtonsMessage_Button_ButtonText{DisplayText: proto.String("Opción B")}},
			},
		}}, []string{"Cabecera", "Cuerpo <b>texto</b>", "Pie", "Opción A", "Opción B"}},
		{"lista", &waE2E.Message{ListMessage: &waE2E.ListMessage{
			Title: proto.String("Título"), Description: proto.String("Descripción"), FooterText: proto.String("Al final"),
			Sections: []*waE2E.ListMessage_Section{{Title: proto.String("Sección"), Rows: []*waE2E.ListMessage_Row{
				{Title: proto.String("Fila uno"), Description: proto.String("Detalle uno")},
				{Title: proto.String("Fila dos")},
			}}},
		}}, []string{"Título", "Descripción", "Al final", "Sección", "Fila uno", "Detalle uno", "Fila dos"}},
		{"plantilla", &waE2E.Message{TemplateMessage: &waE2E.TemplateMessage{
			HydratedTemplate: &waE2E.TemplateMessage_HydratedFourRowTemplate{
				Title:               &waE2E.TemplateMessage_HydratedFourRowTemplate_HydratedTitleText{HydratedTitleText: "Bienvenida"},
				HydratedContentText: proto.String("Contenido de la plantilla"),
				HydratedFooterText:  proto.String("Pie de plantilla"),
				HydratedButtons: []*waE2E.HydratedTemplateButton{{
					HydratedButton: &waE2E.HydratedTemplateButton_QuickReplyButton{QuickReplyButton: &waE2E.HydratedTemplateButton_HydratedQuickReplyButton{DisplayText: proto.String("Ver más")}},
				}},
			},
		}}, []string{"Bienvenida", "Contenido de la plantilla", "Pie de plantilla", "Ver más"}},
		{"interactivo", &waE2E.Message{InteractiveMessage: &waE2E.InteractiveMessage{
			Header: &waE2E.InteractiveMessage_Header{Title: proto.String("Cabecera"), Subtitle: proto.String("Subtítulo")},
			Body:   &waE2E.InteractiveMessage_Body{Text: proto.String("Cuerpo interactivo")},
			Footer: &waE2E.InteractiveMessage_Footer{Text: proto.String("Pie interactivo")},
			InteractiveMessage: &waE2E.InteractiveMessage_NativeFlowMessage_{NativeFlowMessage: &waE2E.InteractiveMessage_NativeFlowMessage{
				Buttons: []*waE2E.InteractiveMessage_NativeFlowMessage_NativeFlowButton{{
					Name:             proto.String("quick_reply"),
					ButtonParamsJSON: proto.String(`{"display_text":"Pagar ahora","id":"p1"}`),
				}},
			}},
		}}, []string{"Cabecera", "Subtítulo", "Cuerpo interactivo", "Pie interactivo", "Pagar ahora"}},
		{"carrusel", &waE2E.Message{InteractiveMessage: &waE2E.InteractiveMessage{
			Body: &waE2E.InteractiveMessage_Body{Text: proto.String("Opciones del carrusel")},
			InteractiveMessage: &waE2E.InteractiveMessage_CarouselMessage_{CarouselMessage: &waE2E.InteractiveMessage_CarouselMessage{
				Cards: []*waE2E.InteractiveMessage{
					{
						Header: &waE2E.InteractiveMessage_Header{Title: proto.String("Tarjeta uno")},
						Body:   &waE2E.InteractiveMessage_Body{Text: proto.String("Detalle uno")},
						Footer: &waE2E.InteractiveMessage_Footer{Text: proto.String("Pie uno")},
						InteractiveMessage: &waE2E.InteractiveMessage_NativeFlowMessage_{NativeFlowMessage: &waE2E.InteractiveMessage_NativeFlowMessage{
							Buttons: []*waE2E.InteractiveMessage_NativeFlowMessage_NativeFlowButton{{Name: proto.String("quick_reply"), ButtonParamsJSON: proto.String(`{"display_text":"Elegir uno"}`)}},
						}},
					},
					{Header: &waE2E.InteractiveMessage_Header{Title: proto.String("Tarjeta dos")}},
				},
			}},
		}}, []string{"Opciones del carrusel", "Tarjeta uno", "Detalle uno", "Pie uno", "Elegir uno", "Tarjeta dos"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assertStoredBothWays(t, tc.msg, func(t *testing.T, m store.Message) {
				if m.Kind != "text" || m.Text == nil {
					t.Fatalf("mensaje = %+v", m)
				}
				for _, want := range tc.want {
					if !strings.Contains(*m.Text, want) {
						t.Fatalf("falta %q en %q", want, *m.Text)
					}
				}
			})
		})
	}
}

func TestResponsesNeverShowInternalCodesOrDuplicateLines(t *testing.T) {
	response := func(msg *waE2E.Message) string {
		t.Helper()
		c := classifyMessage(msg)
		if c.Ignored || c.Kind != "text" || c.Text == nil {
			t.Fatalf("respuesta = %+v", c)
		}
		return *c.Text
	}
	list := func(title, desc, row string) *waE2E.Message {
		return &waE2E.Message{ListResponseMessage: &waE2E.ListResponseMessage{
			Title: proto.String(title), Description: proto.String(desc),
			SingleSelectReply: &waE2E.ListResponseMessage_SingleSelectReply{SelectedRowID: proto.String(row)},
		}}
	}
	if got := response(list("Menú", "Elige una opción", "fila_2")); got != "Menú\nElige una opción" {
		t.Fatalf("lista con título y descripción = %q", got)
	}
	if got := response(list("Igual", "Igual", "fila_2")); got != "Igual" {
		t.Fatalf("lista duplicada = %q", got)
	}
	if got := response(list("Solo título", "", "fila_2")); got != "Solo título" {
		t.Fatalf("lista con título = %q", got)
	}
	if got := response(list("", "Solo descripción", "fila_2")); got != "Solo descripción" {
		t.Fatalf("lista con descripción = %q", got)
	}
	if got := response(list("", "", "fila_2")); got != "fila_2" {
		t.Fatalf("lista sin texto = %q", got)
	}
	button := func(display, id string) *waE2E.Message {
		x := &waE2E.ButtonsResponseMessage{SelectedButtonID: proto.String(id)}
		if display != "" {
			x.Response = &waE2E.ButtonsResponseMessage_SelectedDisplayText{SelectedDisplayText: display}
		}
		return &waE2E.Message{ButtonsResponseMessage: x}
	}
	if got := response(button("", "btn_1")); got != "Respuesta a botón" {
		t.Fatalf("ID opaco = %q", got)
	}
	if got := response(button("", "Confirmar")); got != "Confirmar" {
		t.Fatalf("ID legible = %q", got)
	}
	if got := response(button("Texto visible", "btn_1")); got != "Texto visible" {
		t.Fatalf("texto visible = %q", got)
	}
	template := func(display, id string) *waE2E.Message {
		return &waE2E.Message{TemplateButtonReplyMessage: &waE2E.TemplateButtonReplyMessage{
			SelectedID: proto.String(id), SelectedDisplayText: proto.String(display),
		}}
	}
	if got := response(template("", "tpl_1")); got != "Respuesta a botón" {
		t.Fatalf("ID de plantilla = %q", got)
	}
	if got := response(template("", "Llamar")); got != "Llamar" {
		t.Fatalf("ID legible de plantilla = %q", got)
	}
	flow := &waE2E.Message{InteractiveResponseMessage: &waE2E.InteractiveResponseMessage{
		InteractiveResponseMessage: &waE2E.InteractiveResponseMessage_NativeFlowResponseMessage_{
			NativeFlowResponseMessage: &waE2E.InteractiveResponseMessage_NativeFlowResponseMessage{
				Name: proto.String("menu_options"), ParamsJSON: proto.String(`{"display_text":"Valor oculto","id":"x"}`),
			},
		},
	}}
	if got := response(flow); got != "Respuesta enviada" || strings.Contains(got, "menu_options") || strings.Contains(got, "Valor oculto") {
		t.Fatalf("respuesta interactiva = %q", got)
	}
}

func TestInteractiveOptionsAvoidInternalNames(t *testing.T) {
	msg := &waE2E.Message{InteractiveMessage: &waE2E.InteractiveMessage{
		Body: &waE2E.InteractiveMessage_Body{Text: proto.String("Elige")},
		InteractiveMessage: &waE2E.InteractiveMessage_NativeFlowMessage_{NativeFlowMessage: &waE2E.InteractiveMessage_NativeFlowMessage{
			Buttons: []*waE2E.InteractiveMessage_NativeFlowMessage_NativeFlowButton{
				{Name: proto.String("cta_url")},
				{Name: proto.String("quick_reply"), ButtonParamsJSON: proto.String(`{"secret_id":"no visible"}`)},
				{Name: proto.String("copy_code")},
				{Name: proto.String("call_permission_request")},
			},
		}},
	}}
	c := classifyMessage(msg)
	if c.Kind != "text" || c.Text == nil {
		t.Fatalf("interactivo = %+v", c)
	}
	text := *c.Text
	for _, forbidden := range []string{"cta_url", "quick_reply", "copy_code", "call_permission_request", "secret_id", "no visible"} {
		if strings.Contains(text, forbidden) {
			t.Fatalf("se coló %q en %q", forbidden, text)
		}
	}
	for _, want := range []string{"Enlace", "Copiar código", "Llamar"} {
		if !strings.Contains(text, want) {
			t.Fatalf("falta %q en %q", want, text)
		}
	}
	buttons := classifyMessage(&waE2E.Message{ButtonsMessage: &waE2E.ButtonsMessage{
		ContentText: proto.String("Elige"),
		Buttons: []*waE2E.ButtonsMessage_Button{
			{ButtonID: proto.String("btn_1")},
			{ButtonID: proto.String("Confirmar")},
		},
	}})
	if buttons.Text == nil || strings.Contains(*buttons.Text, "btn_1") || !strings.Contains(*buttons.Text, "Confirmar") {
		t.Fatalf("botones recibidos = %+v", buttons.Text)
	}
	rows := classifyMessage(&waE2E.Message{ListMessage: &waE2E.ListMessage{Sections: []*waE2E.ListMessage_Section{{
		Rows: []*waE2E.ListMessage_Row{{RowID: proto.String("fila_1")}, {Title: proto.String("Visible")}},
	}}}})
	if rows.Text == nil || strings.Contains(*rows.Text, "fila_1") || !strings.Contains(*rows.Text, "Visible") {
		t.Fatalf("filas recibidas = %+v", rows.Text)
	}
}

func TestBusinessMessagesAreBounded(t *testing.T) {
	buttons := make([]*waE2E.ButtonsMessage_Button, 500)
	for i := range buttons {
		buttons[i] = &waE2E.ButtonsMessage_Button{ButtonText: &waE2E.ButtonsMessage_Button_ButtonText{DisplayText: proto.String(strings.Repeat("x", 2000))}}
	}
	msg := &waE2E.Message{ButtonsMessage: &waE2E.ButtonsMessage{ContentText: proto.String(strings.Repeat("y", 5000)), Buttons: buttons}}
	classified := classifyMessage(msg)
	if classified.Text == nil {
		t.Fatal("sin texto")
	}
	if got := len([]rune(*classified.Text)); got > 4500 {
		t.Fatalf("texto sin tope: %d", got)
	}
	if got := strings.Count(*classified.Text, "• "); got > 20 {
		t.Fatalf("opciones sin tope: %d", got)
	}
}

func TestWrappersKeepInteractiveResponsesAndViewOnceHidesContent(t *testing.T) {
	inner := &waE2E.Message{ButtonsResponseMessage: &waE2E.ButtonsResponseMessage{
		SelectedButtonID: proto.String("btn"),
		Response:         &waE2E.ButtonsResponseMessage_SelectedDisplayText{SelectedDisplayText: "Elegido"},
	}}
	families := map[string]*waE2E.Message{
		"respuesta": inner,
		"botones": &waE2E.Message{ButtonsMessage: &waE2E.ButtonsMessage{
			ContentText: proto.String("Cuerpo del bot"), FooterText: proto.String("Pie del bot"),
			Buttons: []*waE2E.ButtonsMessage_Button{{ButtonText: &waE2E.ButtonsMessage_Button_ButtonText{DisplayText: proto.String("Opción")}}},
		}},
		"pago":        {SendPaymentMessage: &waE2E.SendPaymentMessage{}},
		"desconocido": {PlaceholderMessage: &waE2E.PlaceholderMessage{}},
	}
	for family, msg := range families {
		for name, wrapped := range map[string]*waE2E.Message{
			"efímero":    {EphemeralMessage: &waE2E.FutureProofMessage{Message: msg}},
			"deviceSent": {DeviceSentMessage: &waE2E.DeviceSentMessage{Message: msg}},
		} {
			assertStoredBothWays(t, wrapped, func(t *testing.T, m store.Message) {
				if family == "desconocido" {
					if m.Kind != "unsupported" || m.Text != nil || m.Caption != nil || m.ViewOnce {
						t.Fatalf("%s/%s: %+v", family, name, m)
					}
					return
				}
				if m.Kind != "text" || m.Text == nil || strings.TrimSpace(*m.Text) == "" || m.ViewOnce {
					t.Fatalf("%s/%s: %+v", family, name, m)
				}
			})
		}
		once := &waE2E.Message{ViewOnceMessageV2: &waE2E.FutureProofMessage{Message: msg}}
		assertStoredBothWays(t, once, func(t *testing.T, m store.Message) {
			if !m.ViewOnce || m.Kind != "unsupported" || m.Text != nil || m.Caption != nil || m.Media != nil {
				t.Fatalf("%s ver una vez mostró contenido: %+v", family, m)
			}
		})
	}
	photo := &waE2E.Message{ViewOnceMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{
		ImageMessage: &waE2E.ImageMessage{Caption: proto.String("secreto"), Mimetype: proto.String("image/jpeg")},
	}}}
	assertStoredBothWays(t, photo, func(t *testing.T, m store.Message) {
		if !m.ViewOnce || m.Text != nil || m.Caption != nil || m.Media != nil {
			t.Fatalf("ver una vez guardó contenido: %+v", m)
		}
	})
}

func TestUnknownAndPaymentSayWhatTheyAre(t *testing.T) {
	unknown := &waE2E.Message{PlaceholderMessage: &waE2E.PlaceholderMessage{}, MessageContextInfo: &waE2E.MessageContextInfo{}}
	assertStoredBothWays(t, unknown, func(t *testing.T, m store.Message) {
		if m.Kind != "unsupported" || m.Text != nil || m.Caption != nil || store.PreviewMessage(m) != store.UnsupportedPreview || store.UnsupportedPreview != "Ábrelo en tu teléfono para verlo" {
			t.Fatalf("desconocido = %+v", m)
		}
	})
	raw := &waE2E.Message{MessageContextInfo: &waE2E.MessageContextInfo{}}
	raw.ProtoReflect().SetUnknown(protoreflect.RawFields{0xa0, 0x1f, 0x01})
	if got := classifyMessage(raw); got.Kind != "unsupported" || got.Text != nil || got.Preview != store.UnsupportedPreview {
		t.Fatalf("bruto = %+v", got)
	}
	payments := []*waE2E.Message{
		{SendPaymentMessage: &waE2E.SendPaymentMessage{}},
		{RequestPaymentMessage: &waE2E.RequestPaymentMessage{}},
		{PaymentInviteMessage: &waE2E.PaymentInviteMessage{}},
		{PaymentReminderMessage: &waE2E.PaymentReminderMessage{}},
		{SplitPaymentMessage: &waE2E.SplitPaymentMessage{}},
		{PaymentDetailsMessage: &waE2E.PaymentDetailsMessage{}},
		{UpiQrImageMessage: &waE2E.UpiQrImageMessage{}},
	}
	for i, msg := range payments {
		t.Run("pago-"+strconv.Itoa(i), func(t *testing.T) {
			assertStoredBothWays(t, msg, func(t *testing.T, stored store.Message) {
				if stored.Text == nil || !strings.Contains(*stored.Text, "Pago: ábrelo en el teléfono") {
					t.Fatalf("pago = %+v", stored)
				}
			})
		})
	}
}

func TestMoreReadableTypesAndInternalFields(t *testing.T) {
	cases := []*waE2E.Message{
		{HighlyStructuredMessage: &waE2E.HighlyStructuredMessage{FallbackLg: proto.String("Resumen HSM")}},
		{Chat: &waE2E.Chat{DisplayName: proto.String("Chat compartido")}},
		{StickerPackMessage: &waE2E.StickerPackMessage{Name: proto.String("Paquete uno"), Caption: proto.String("Pie del paquete")}},
		{CommentMessage: &waE2E.CommentMessage{Message: &waE2E.Message{Conversation: proto.String("Comentario visible")}}},
		{PollResultSnapshotMessage: &waE2E.PollResultSnapshotMessage{Name: proto.String("¿Qué plan?"), PollVotes: []*waE2E.PollResultSnapshotMessage_PollVote{{OptionName: proto.String("Sí"), OptionVoteCount: proto.Int64(3)}}}},
		{QuestionResponseMessage: &waE2E.QuestionResponseMessage{Text: proto.String("Respuesta a pregunta")}},
		{StatusQuestionAnswerMessage: &waE2E.StatusQuestionAnswerMessage{Text: proto.String("Respuesta a estado")}},
		{StatusQuotedMessage: &waE2E.StatusQuotedMessage{Text: proto.String("Estado citado")}},
		{MusicMessage: &waE2E.MusicMessage{EmbeddedMusic: &waE2E.EmbeddedMusic{Title: proto.String("Canción"), Author: proto.String("Artista")}}},
	}
	for i, msg := range cases {
		t.Run("tipo-"+strconv.Itoa(i), func(t *testing.T) {
			assertStoredBothWays(t, msg, func(t *testing.T, stored store.Message) {
				if stored.Kind != "text" || stored.Text == nil || strings.TrimSpace(*stored.Text) == "" {
					t.Fatalf("sin texto: %+v", stored)
				}
			})
		})
	}
	instant := classifyMessage(&waE2E.Message{InstantImageMessage: &waE2E.ImageMessage{Caption: proto.String("Foto instantánea")}})
	if instant.Ignored || instant.Kind != "image" || strValue(instant.Caption) != "Foto instantánea" {
		t.Fatalf("foto instantánea: %+v", instant)
	}
	invite := classifyMessage(&waE2E.Message{NewsletterFollowerInviteMessageV2: &waE2E.NewsletterFollowerInviteMessage{Caption: proto.String("Sigue el canal")}})
	if invite.Ignored || invite.Kind != "newsletter_invite" || strValue(invite.Caption) != "Sigue el canal" {
		t.Fatalf("invitación a canal: %+v", invite)
	}
	internal := []*waE2E.Message{
		{SecretEncryptedMessage: &waE2E.SecretEncryptedMessage{}},
		{StatusNotificationMessage: &waE2E.StatusNotificationMessage{}},
		{StatusLinkPreviewMetadata: &waE2E.StatusLinkPreviewMetadata{}},
		{GroupRootKeyShare: &waE2E.GroupRootKeyShare{}},
		{RootSecretDistributeMessage: &waE2E.RootSecretDistributeMessage{}},
		{PollAddOptionMessage: &waE2E.PollAddOptionMessage{}},
	}
	for i, msg := range internal {
		classified := classifyMessage(msg)
		if !classified.Ignored || classified.Kind != "" {
			t.Fatalf("interno %d pintó burbuja: %+v", i, classified)
		}
	}
}

func TestViewOncePreviewEventDoesNotLeak(t *testing.T) {
	s, en, seen := v2Engine(t)
	msg := &waE2E.Message{ViewOnceMessageV2: &waE2E.FutureProofMessage{Message: &waE2E.Message{
		ButtonsResponseMessage: &waE2E.ButtonsResponseMessage{
			Response: &waE2E.ButtonsResponseMessage_SelectedDisplayText{SelectedDisplayText: "secreto"},
		},
	}}}
	v2In(en, v2Ana, v2Ana, "v1", v2At(10), msg)
	m := v2Msg(t, s, v2Ana, "v1")
	if m.Kind != "unsupported" || !m.ViewOnce || m.Text != nil || m.Caption != nil {
		t.Fatalf("marcador = %+v", m)
	}
	ev := lastMessageEvent(*seen)
	if ev.data["preview"] != store.ViewOncePreview || v2Preview(v2Chat(t, s, v2Ana)) != store.ViewOncePreview {
		t.Fatalf("vista previa = %+v / %q", ev.data["preview"], v2Preview(v2Chat(t, s, v2Ana)))
	}
}
