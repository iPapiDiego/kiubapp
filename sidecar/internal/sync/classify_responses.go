package sync

import (
	"strings"
	"unicode"
	"unicode/utf8"

	"go.mau.fi/whatsmeow/proto/waE2E"
)

// classifyResponseContent reconoce lo que eligió una persona en un botón, una
// lista, una plantilla o un flujo interactivo y lo guarda como texto normal.
func classifyResponseContent(core *waE2E.Message, out *classifiedMessage) bool {
	switch {
	case core.GetButtonsResponseMessage() != nil:
		x := core.GetButtonsResponseMessage()
		out.Kind = "text"
		out.Text = optional(buttonReplyText(x.GetSelectedDisplayText(), x.GetSelectedButtonID()))
		out.Context = x.GetContextInfo()
		return true
	case core.GetListResponseMessage() != nil:
		x := core.GetListResponseMessage()
		w := newTextWriter()
		title, description := strings.TrimSpace(x.GetTitle()), strings.TrimSpace(x.GetDescription())
		w.add(title)
		if description != "" && description != title {
			w.add(description)
		}
		if title == "" && description == "" {
			w.add(x.GetSingleSelectReply().GetSelectedRowID())
		}
		out.Kind = "text"
		out.Text = optional(w.text("Lista"))
		out.Context = x.GetContextInfo()
		return true
	case core.GetTemplateButtonReplyMessage() != nil:
		x := core.GetTemplateButtonReplyMessage()
		out.Kind = "text"
		out.Text = optional(buttonReplyText(x.GetSelectedDisplayText(), x.GetSelectedID()))
		out.Context = x.GetContextInfo()
		return true
	case core.GetInteractiveResponseMessage() != nil:
		x := core.GetInteractiveResponseMessage()
		out.Kind = "text"
		out.Text = optional(firstNonEmpty(x.GetBody().GetText(), "Respuesta enviada"))
		out.Context = x.GetContextInfo()
		return true
	}
	return false
}

func buttonReplyText(displayText, id string) string {
	if text := strings.TrimSpace(displayText); text != "" {
		return text
	}
	if readableReplyID(id) {
		return strings.TrimSpace(id)
	}
	return "Respuesta a botón"
}

// readableReplyID deja pasar solo IDs que parecen texto escrito por una persona.
func readableReplyID(id string) bool {
	id = strings.TrimSpace(id)
	if id == "" || utf8.RuneCountInString(id) > 64 {
		return false
	}
	if strings.ContainsAny(id, "_/:\\|@#{}[]<>=~`^*") || strings.ContainsAny(id, "\r\n\t") {
		return false
	}
	letters := 0
	for _, r := range id {
		switch {
		case unicode.IsLetter(r) || unicode.IsMark(r):
			letters++
		case unicode.IsSpace(r) || unicode.IsDigit(r) || unicode.IsPunct(r):
		default:
			return false
		}
	}
	if letters == 0 {
		return false
	}
	if !strings.ContainsAny(id, " ") {
		if strings.ContainsAny(id, "-.") || strings.ContainsFunc(id, unicode.IsDigit) {
			return false
		}
		if utf8.RuneCountInString(id) >= 24 && id == strings.ToLower(id) {
			return false
		}
	}
	return true
}
