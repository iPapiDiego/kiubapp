package sync

import (
	"strconv"
	"strings"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"whatsapp-app/sidecar/internal/store"
)

// classifyBusinessContent reconoce mensajes de empresa e interactivos: botones,
// listas, plantillas, mensajes interactivos, productos y pedidos.
func classifyBusinessContent(core *waE2E.Message, out *classifiedMessage) bool {
	switch {
	case core.GetButtonsMessage() != nil:
		x := core.GetButtonsMessage()
		w := newTextWriter()
		addButtonsHeader(w, x)
		w.add(x.GetContentText())
		for _, button := range x.GetButtons() {
			if button == nil {
				continue
			}
			label := strings.TrimSpace(button.GetButtonText().GetDisplayText())
			if label == "" && readableReplyID(button.GetButtonID()) {
				label = strings.TrimSpace(button.GetButtonID())
			}
			if label == "" {
				label = nativeFlowText(button.GetNativeFlowInfo().GetName(), button.GetNativeFlowInfo().GetParamsJSON())
			}
			w.option(label)
		}
		w.add(x.GetFooterText())
		out.Kind = "text"
		out.Text = optional(w.text("Botones"))
		out.Context = x.GetContextInfo()
		return true
	case core.GetListMessage() != nil:
		x := core.GetListMessage()
		w := newTextWriter()
		w.add(x.GetTitle())
		w.add(x.GetDescription())
		addListSections(w, x)
		w.add(x.GetButtonText())
		w.add(x.GetFooterText())
		out.Kind = "text"
		out.Text = optional(w.text("Lista"))
		out.Context = x.GetContextInfo()
		return true
	case core.GetTemplateMessage() != nil:
		x := core.GetTemplateMessage()
		out.Kind = "text"
		out.Text = optional(templateText(x))
		out.Context = x.GetContextInfo()
		return true
	case core.GetInteractiveMessage() != nil:
		x := core.GetInteractiveMessage()
		w := newTextWriter()
		addInteractive(w, x, 0)
		out.Kind = "text"
		out.Text = optional(w.text("Mensaje interactivo"))
		out.Context = x.GetContextInfo()
		return true
	case core.GetProductMessage() != nil:
		x := core.GetProductMessage()
		out.Kind = "product"
		out.Caption = optional(firstNonEmpty(
			x.GetBody(),
			x.GetProduct().GetTitle(),
			x.GetProduct().GetDescription(),
			x.GetCatalog().GetTitle(),
			x.GetCatalog().GetDescription(),
		))
		out.Context = x.GetContextInfo()
		return true
	case core.GetOrderMessage() != nil:
		x := core.GetOrderMessage()
		out.Kind = "order"
		out.Caption = optional(firstNonEmpty(x.GetMessage(), x.GetOrderTitle()))
		out.Context = x.GetContextInfo()
		return true
	}
	return false
}

func addButtonsHeader(w *textWriter, x *waE2E.ButtonsMessage) {
	if text := x.GetText(); text != "" {
		w.add(text)
		return
	}
	w.add(firstNonEmpty(
		x.GetDocumentMessage().GetFileName(),
		x.GetImageMessage().GetCaption(),
		x.GetVideoMessage().GetCaption(),
		x.GetLocationMessage().GetName(),
		mediaHeaderLabel(x),
	))
}

func mediaHeaderLabel(x *waE2E.ButtonsMessage) string {
	switch {
	case x.GetDocumentMessage() != nil:
		return store.KindLabel("document")
	case x.GetImageMessage() != nil:
		return store.KindLabel("image")
	case x.GetVideoMessage() != nil:
		return store.KindLabel("video")
	case x.GetLocationMessage() != nil:
		return store.KindLabel("location")
	}
	return ""
}

func addListSections(w *textWriter, x *waE2E.ListMessage) {
	rows := 0
	for i, section := range x.GetSections() {
		if i >= businessMaxSections || rows >= businessMaxRows {
			break
		}
		if section == nil {
			continue
		}
		w.add(section.GetTitle())
		for _, row := range section.GetRows() {
			if rows >= businessMaxRows {
				break
			}
			if row == nil {
				continue
			}
			title := strings.TrimSpace(row.GetTitle())
			desc := strings.TrimSpace(row.GetDescription())
			if title != "" {
				w.option(title)
			}
			if desc != "" && desc != title {
				w.add(desc)
			}
			if title != "" || desc != "" {
				rows++
			}
		}
	}
	if info := x.GetProductListInfo(); info != nil {
		for i, section := range info.GetProductSections() {
			if i >= businessMaxSections {
				break
			}
			if section != nil {
				w.option(section.GetTitle())
			}
		}
	}
}

func templateText(x *waE2E.TemplateMessage) string {
	if x == nil {
		return "Plantilla"
	}
	w := newTextWriter()
	if h := x.GetHydratedTemplate(); h != nil {
		addHydratedTemplate(w, h)
	} else if h := x.GetHydratedFourRowTemplate(); h != nil {
		addHydratedTemplate(w, h)
	} else if h := x.GetInteractiveMessageTemplate(); h != nil {
		addInteractive(w, h, 0)
	} else if f := x.GetFourRowTemplate(); f != nil {
		addFourRowTemplate(w, f)
	}
	return w.text("Plantilla")
}

func addHydratedTemplate(w *textWriter, h *waE2E.TemplateMessage_HydratedFourRowTemplate) {
	if h == nil {
		return
	}
	if text := h.GetHydratedTitleText(); text != "" {
		w.add(text)
	} else {
		w.add(firstNonEmpty(
			h.GetDocumentMessage().GetFileName(),
			h.GetImageMessage().GetCaption(),
			h.GetVideoMessage().GetCaption(),
			h.GetLocationMessage().GetName(),
			hydratedTitleLabel(h),
		))
	}
	w.add(h.GetHydratedContentText())
	for _, button := range h.GetHydratedButtons() {
		if button == nil {
			continue
		}
		w.option(firstNonEmpty(
			button.GetQuickReplyButton().GetDisplayText(),
			button.GetUrlButton().GetDisplayText(),
			button.GetCallButton().GetDisplayText(),
		))
	}
	w.add(h.GetHydratedFooterText())
}

func hydratedTitleLabel(h *waE2E.TemplateMessage_HydratedFourRowTemplate) string {
	switch {
	case h.GetDocumentMessage() != nil:
		return store.KindLabel("document")
	case h.GetImageMessage() != nil:
		return store.KindLabel("image")
	case h.GetVideoMessage() != nil:
		return store.KindLabel("video")
	case h.GetLocationMessage() != nil:
		return store.KindLabel("location")
	}
	return ""
}

func addFourRowTemplate(w *textWriter, f *waE2E.TemplateMessage_FourRowTemplate) {
	if f == nil {
		return
	}
	w.add(firstNonEmpty(
		hsmText(f.GetHighlyStructuredMessage()),
		f.GetDocumentMessage().GetFileName(),
		f.GetImageMessage().GetCaption(),
		f.GetVideoMessage().GetCaption(),
		f.GetLocationMessage().GetName(),
	))
	w.add(hsmText(f.GetContent()))
	for _, button := range f.GetButtons() {
		if button == nil {
			continue
		}
		w.option(firstNonEmpty(
			hsmText(button.GetQuickReplyButton().GetDisplayText()),
			hsmText(button.GetUrlButton().GetDisplayText()),
			hsmText(button.GetCallButton().GetDisplayText()),
		))
	}
	w.add(hsmText(f.GetFooter()))
}

func addInteractive(w *textWriter, x *waE2E.InteractiveMessage, depth int) {
	if x == nil {
		return
	}
	if depth > 2 {
		w.add(x.GetBody().GetText())
		return
	}
	if h := x.GetHeader(); h != nil {
		w.add(h.GetTitle())
		w.add(h.GetSubtitle())
		mediaText := firstNonEmpty(
			h.GetImageMessage().GetCaption(),
			h.GetVideoMessage().GetCaption(),
			h.GetDocumentMessage().GetFileName(),
			h.GetLocationMessage().GetName(),
			h.GetProductMessage().GetProduct().GetTitle(),
			h.GetBloksWidget().GetFallback(),
		)
		if mediaText != "" && mediaText != h.GetTitle() {
			w.add(mediaText)
		} else if h.GetTitle() == "" && h.GetSubtitle() == "" {
			w.add(interactiveHeaderLabel(h))
		}
	}
	w.add(x.GetBody().GetText())
	w.add(x.GetBloksWidget().GetFallback())
	if flow := x.GetNativeFlowMessage(); flow != nil {
		for _, button := range flow.GetButtons() {
			if button == nil {
				continue
			}
			w.option(nativeFlowText(button.GetName(), button.GetButtonParamsJSON()))
		}
	}
	if carousel := x.GetCarouselMessage(); carousel != nil {
		for i, card := range carousel.GetCards() {
			if i >= businessMaxCards {
				break
			}
			if card == nil {
				continue
			}
			w.add("Tarjeta " + strconv.Itoa(i+1))
			addInteractive(w, card, depth+1)
		}
	}
	w.add(x.GetFooter().GetText())
}

func interactiveHeaderLabel(h *waE2E.InteractiveMessage_Header) string {
	switch {
	case h.GetImageMessage() != nil:
		return store.KindLabel("image")
	case h.GetVideoMessage() != nil:
		return store.KindLabel("video")
	case h.GetDocumentMessage() != nil:
		return store.KindLabel("document")
	case h.GetLocationMessage() != nil:
		return store.KindLabel("location")
	case h.GetProductMessage() != nil:
		return store.KindLabel("product")
	}
	return ""
}
