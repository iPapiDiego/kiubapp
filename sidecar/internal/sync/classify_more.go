package sync

import (
	"strconv"
	"strings"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"whatsapp-app/sidecar/internal/store"
)

// classifyOtherContent reconoce el resto de campos visibles de waE2E.Message
// que no son multimedia ni mensajes de empresa, y los muestra como texto.
func classifyOtherContent(core *waE2E.Message, out *classifiedMessage, depth int) bool {
	switch {
	case core.GetHighlyStructuredMessage() != nil:
		x := core.GetHighlyStructuredMessage()
		out.Kind = "text"
		out.Text = optional(firstNonEmpty(hsmText(x), "Mensaje"))
		out.Context = x.GetHydratedHsm().GetContextInfo()
		return true
	case core.GetChat() != nil:
		x := core.GetChat()
		out.Kind = "text"
		out.Text = optional(firstNonEmpty(x.GetDisplayName(), "Chat"))
		return true
	case core.GetStickerPackMessage() != nil:
		x := core.GetStickerPackMessage()
		w := newTextWriter()
		w.add(x.GetName())
		w.add(x.GetCaption())
		w.add(x.GetPublisher())
		w.add(x.GetPackDescription())
		out.Kind = "text"
		out.Text = optional(w.text("Paquete de stickers"))
		out.Context = x.GetContextInfo()
		return true
	case core.GetCommentMessage() != nil:
		x := core.GetCommentMessage()
		var inner classifiedMessage
		if depth <= maxClassifyDepth {
			inner = classifyMessageAt(x.GetMessage(), depth+1)
		}
		out.Kind = "text"
		out.Text = optional(firstNonEmpty(classifiedText(inner), "Comentario"))
		out.Context = inner.Context
		return true
	case core.GetPollResultSnapshotMessage() != nil || core.GetPollResultSnapshotMessageV3() != nil:
		x := core.GetPollResultSnapshotMessage()
		if x == nil {
			x = core.GetPollResultSnapshotMessageV3()
		}
		w := newTextWriter()
		w.add(x.GetName())
		for i, vote := range x.GetPollVotes() {
			if i >= businessMaxOptions || vote == nil {
				break
			}
			w.option(firstNonEmpty(vote.GetOptionName(), "Opción") + ": " + strconv.FormatInt(vote.GetOptionVoteCount(), 10))
		}
		out.Kind = "text"
		out.Text = optional(w.text("Encuesta"))
		out.Context = x.GetContextInfo()
		return true
	case core.GetQuestionResponseMessage() != nil:
		x := core.GetQuestionResponseMessage()
		out.Kind = "text"
		out.Text = optional(firstNonEmpty(x.GetText(), "Respuesta"))
		return true
	case core.GetStatusQuestionAnswerMessage() != nil:
		x := core.GetStatusQuestionAnswerMessage()
		out.Kind = "text"
		out.Text = optional(firstNonEmpty(x.GetText(), "Respuesta"))
		return true
	case core.GetStatusQuotedMessage() != nil:
		x := core.GetStatusQuotedMessage()
		out.Kind = "text"
		out.Text = optional(firstNonEmpty(x.GetText(), "Estado citado: ábrelo en el teléfono"))
		return true
	case core.GetStatusStickerInteractionMessage() != nil:
		out.Kind = "text"
		out.Text = optional("Interacción con estado: ábrela en el teléfono")
		return true
	case core.GetMusicMessage() != nil:
		x := core.GetMusicMessage()
		w := newTextWriter()
		music := x.GetEmbeddedMusic()
		w.add(music.GetTitle())
		w.add(music.GetAuthor())
		w.add(music.GetArtistAttribution())
		out.Kind = "text"
		out.Text = optional(w.text("Música: ábrela en el teléfono"))
		out.Context = x.GetContextInfo()
		return true
	case core.GetNewsletterFollowerInviteMessageV2() != nil:
		x := core.GetNewsletterFollowerInviteMessageV2()
		out.Kind = "newsletter_invite"
		out.Caption = optional(firstNonEmpty(x.GetCaption(), x.GetNewsletterName()))
		out.Context = x.GetContextInfo()
		return true
	case core.GetInstantImageMessage() != nil:
		x := core.GetInstantImageMessage()
		out.Kind = "image"
		w, h := store.MediaDimensions(x.GetWidth(), x.GetHeight())
		out.Media = &store.Media{MIME: x.GetMimetype(), Size: x.GetFileLength(), HasThumb: len(x.GetJPEGThumbnail()) > 0, Width: w, Height: h}
		out.Caption = optional(x.GetCaption())
		out.Context = x.GetContextInfo()
		return true
	case core.GetInstantVideoMessage() != nil:
		x := core.GetInstantVideoMessage()
		out.Kind = "video"
		w, h := store.MediaDimensions(x.GetWidth(), x.GetHeight())
		out.Media = &store.Media{MIME: x.GetMimetype(), Size: x.GetFileLength(), Duration: x.GetSeconds(), HasThumb: len(x.GetJPEGThumbnail()) > 0, Width: w, Height: h}
		out.Caption = optional(x.GetCaption())
		out.Context = x.GetContextInfo()
		return true
	case core.GetRichResponseMessage() != nil:
		x := core.GetRichResponseMessage()
		w := newTextWriter()
		for _, sub := range x.GetSubmessages() {
			if sub == nil {
				continue
			}
			w.add(sub.GetMessageText())
			for _, block := range sub.GetCodeMetadata().GetCodeBlocks() {
				w.add(block.GetCodeContent())
			}
			w.add(sub.GetTableMetadata().GetTitle())
			for _, row := range sub.GetTableMetadata().GetRows() {
				w.add(strings.Join(row.GetItems(), " | "))
			}
			w.add(sub.GetLatexMetadata().GetText())
			for _, mark := range sub.GetMapMetadata().GetAnnotations() {
				w.add(firstNonEmpty(mark.GetTitle(), mark.GetBody()))
			}
		}
		out.Kind = "text"
		out.Text = optional(w.text("Respuesta de IA: ábrela en el teléfono"))
		out.Context = x.GetContextInfo()
		return true
	}
	return classifyPaymentOrRequest(core, out)
}

func classifyPaymentOrRequest(core *waE2E.Message, out *classifiedMessage) bool {
	switch x := core.GetSendPaymentMessage(); {
	case x != nil:
		return paymentMessage(out, x.GetNoteMessage(), "", nil)
	case core.GetRequestPaymentMessage() != nil:
		y := core.GetRequestPaymentMessage()
		return paymentMessage(out, y.GetNoteMessage(), "", nil)
	case core.GetDeclinePaymentRequestMessage() != nil:
		return paymentMessage(out, nil, "", nil)
	case core.GetCancelPaymentRequestMessage() != nil:
		return paymentMessage(out, nil, "", nil)
	case core.GetInvoiceMessage() != nil:
		y := core.GetInvoiceMessage()
		return paymentMessage(out, nil, y.GetNote(), nil)
	case core.GetPaymentInviteMessage() != nil:
		return paymentMessage(out, nil, "", nil)
	case core.GetPaymentReminderMessage() != nil:
		y := core.GetPaymentReminderMessage()
		return paymentMessage(out, nil, y.GetDescription(), nil)
	case core.GetSplitPaymentMessage() != nil:
		y := core.GetSplitPaymentMessage()
		return paymentMessage(out, nil, y.GetDescription(), y.GetContextInfo())
	case core.GetSplitPaymentUpdateMessage() != nil:
		return paymentMessage(out, nil, "", nil)
	case core.GetPaymentDetailsMessage() != nil:
		y := core.GetPaymentDetailsMessage()
		return paymentMessage(out, nil, "", y.GetContextInfo())
	case core.GetUpiQrImageMessage() != nil:
		return paymentMessage(out, nil, "", nil)
	case core.GetVpcRequestMessage() != nil:
		return phraseMessage(out, "Solicitud: ábrela en el teléfono")
	case core.GetRequestPhoneNumberMessage() != nil:
		x := core.GetRequestPhoneNumberMessage()
		out.Kind = "text"
		out.Text = optional("Solicitud de número: ábrela en el teléfono")
		out.Context = x.GetContextInfo()
		return true
	case core.GetRequestLocationMessage() != nil:
		x := core.GetRequestLocationMessage()
		out.Kind = "text"
		out.Text = optional("Solicitud de ubicación: ábrela en el teléfono")
		out.Context = x.GetContextInfo()
		return true
	case core.GetConditionalRevealMessage() != nil:
		return phraseMessage(out, "Mensaje oculto: ábrelo en el teléfono")
	}
	return false
}

func phraseMessage(out *classifiedMessage, text string) bool {
	out.Kind = "text"
	out.Text = optional(text)
	return true
}

func paymentMessage(out *classifiedMessage, note *waE2E.Message, detail string, ctx *waE2E.ContextInfo) bool {
	w := newTextWriter()
	w.add("Pago: ábrelo en el teléfono")
	w.add(visibleText(note))
	w.add(detail)
	out.Kind = "text"
	out.Text = optional(w.text("Pago: ábrelo en el teléfono"))
	out.Context = ctx
	return true
}

func visibleText(m *waE2E.Message) string {
	if m == nil {
		return ""
	}
	return classifiedText(classifyMessage(m))
}

func classifiedText(c classifiedMessage) string {
	if c.ViewOnce {
		return ""
	}
	if c.Text != nil {
		return *c.Text
	}
	if c.Caption != nil {
		return *c.Caption
	}
	return ""
}

func hsmText(x *waE2E.HighlyStructuredMessage) string {
	if x == nil {
		return ""
	}
	if text := firstNonEmpty(x.GetFallbackLg(), x.GetFallbackLc(), x.GetDeterministicLg(), x.GetDeterministicLc()); text != "" {
		return text
	}
	if h := x.GetHydratedHsm(); h != nil {
		text := templateText(h)
		if text != "Plantilla" {
			return text
		}
	}
	return ""
}
