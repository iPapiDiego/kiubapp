package sync

import (
	"strings"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/reflect/protoreflect"
	"whatsapp-app/sidecar/internal/store"
)

// classifiedMessage es el resultado único de clasificar un mensaje entrante.
type classifiedMessage struct {
	Core     *waE2E.Message
	Ignored  bool
	ViewOnce bool
	Kind     string
	Text     *string
	Caption  *string
	Media    *store.Media
	Link     *store.LinkPreview
	Context  *waE2E.ContextInfo
	Preview  string
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

func previewText(value string) string {
	r := []rune(strings.TrimSpace(value))
	if len(r) > 120 {
		r = r[:120]
	}
	return string(r)
}

func futureProofInner(m *waE2E.Message) *waE2E.FutureProofMessage {
	switch {
	case m.GetEphemeralMessage() != nil:
		return m.GetEphemeralMessage()
	case m.GetDocumentWithCaptionMessage() != nil:
		return m.GetDocumentWithCaptionMessage()
	case m.GetGroupMentionedMessage() != nil:
		return m.GetGroupMentionedMessage()
	case m.GetBotInvokeMessage() != nil:
		return m.GetBotInvokeMessage()
	case m.GetLottieStickerMessage() != nil:
		return m.GetLottieStickerMessage()
	case m.GetEventCoverImage() != nil:
		return m.GetEventCoverImage()
	case m.GetStatusMentionMessage() != nil:
		return m.GetStatusMentionMessage()
	case m.GetPollCreationOptionImageMessage() != nil:
		return m.GetPollCreationOptionImageMessage()
	case m.GetAssociatedChildMessage() != nil:
		return m.GetAssociatedChildMessage()
	case m.GetGroupStatusMentionMessage() != nil:
		return m.GetGroupStatusMentionMessage()
	case m.GetPollCreationMessageV4() != nil:
		return m.GetPollCreationMessageV4()
	case m.GetStatusAddYours() != nil:
		return m.GetStatusAddYours()
	case m.GetGroupStatusMessage() != nil:
		return m.GetGroupStatusMessage()
	case m.GetLimitSharingMessage() != nil:
		return m.GetLimitSharingMessage()
	case m.GetBotTaskMessage() != nil:
		return m.GetBotTaskMessage()
	case m.GetQuestionMessage() != nil:
		return m.GetQuestionMessage()
	case m.GetGroupStatusMessageV2() != nil:
		return m.GetGroupStatusMessageV2()
	case m.GetBotForwardedMessage() != nil:
		return m.GetBotForwardedMessage()
	case m.GetQuestionReplyMessage() != nil:
		return m.GetQuestionReplyMessage()
	case m.GetNewsletterAdminProfileMessage() != nil:
		return m.GetNewsletterAdminProfileMessage()
	case m.GetSpoilerMessage() != nil:
		return m.GetSpoilerMessage()
	case m.GetNewsletterAdminProfileStatusMessage() != nil:
		return m.GetNewsletterAdminProfileStatusMessage()
	case m.GetBotPlatformRegistrationSuccessMessage() != nil:
		return m.GetBotPlatformRegistrationSuccessMessage()
	case m.GetNewsletterScheduledMessage() != nil:
		return m.GetNewsletterScheduledMessage()
	case m.GetAcp2SettingMessage() != nil:
		return m.GetAcp2SettingMessage()
	case m.GetAudioStickerMessage() != nil:
		return m.GetAudioStickerMessage()
	case m.GetBotGroupParticipantMessage() != nil:
		return m.GetBotGroupParticipantMessage()
	case m.GetAudioStickerPackMessage() != nil:
		return m.GetAudioStickerPackMessage()
	}
	return nil
}

var nonContentFields = map[protoreflect.Name]struct{}{
	"senderKeyDistributionMessage":               {},
	"fastRatchetKeySenderKeyDistributionMessage": {},
	"messageContextInfo":                         {},
	"pinInChatMessage":                           {},
	"keepInChatMessage":                          {},
	"pollUpdateMessage":                          {},
	"pollAddOptionMessage":                       {},
	"encReactionMessage":                         {},
	"encEventResponseMessage":                    {},
	"encCommentMessage":                          {},
	"albumMessage":                               {},
	"stickerSyncRmrMessage":                      {},
	"groupRootKeyShare":                          {},
	"rootSecretDistributeMessage":                {},
	"messageHistoryBundle":                       {},
	"messageHistoryNotice":                       {},
	"call":                                       {},
	"callLogMesssage":                            {},
	"bcallMessage":                               {},
	"scheduledCallCreationMessage":               {},
	"scheduledCallEditMessage":                   {},
}

func isNonContentOnly(core *waE2E.Message) bool {
	if core == nil || len(core.ProtoReflect().GetUnknown()) > 0 {
		return false
	}
	only := true
	core.ProtoReflect().Range(func(fd protoreflect.FieldDescriptor, _ protoreflect.Value) bool {
		if _, ok := nonContentFields[fd.Name()]; !ok {
			only = false
			return false
		}
		return true
	})
	return only
}

func pollCreationMessage(core *waE2E.Message) *waE2E.PollCreationMessage {
	switch {
	case core.GetPollCreationMessage() != nil:
		return core.GetPollCreationMessage()
	case core.GetPollCreationMessageV2() != nil:
		return core.GetPollCreationMessageV2()
	case core.GetPollCreationMessageV3() != nil:
		return core.GetPollCreationMessageV3()
	case core.GetPollCreationMessageV5() != nil:
		return core.GetPollCreationMessageV5()
	case core.GetPollCreationMessageV6() != nil:
		return core.GetPollCreationMessageV6()
	}
	return nil
}

func templateText(x *waE2E.TemplateMessage) string {
	if x == nil {
		return ""
	}
	if h := x.GetHydratedTemplate(); h != nil {
		if text := firstNonEmpty(h.GetHydratedContentText(), h.GetHydratedTitleText()); text != "" {
			return text
		}
	}
	if h := x.GetHydratedFourRowTemplate(); h != nil {
		if text := firstNonEmpty(h.GetHydratedContentText(), h.GetHydratedTitleText()); text != "" {
			return text
		}
	}
	if m := x.GetInteractiveMessageTemplate(); m != nil {
		if text := firstNonEmpty(m.GetBody().GetText(), m.GetHeader().GetTitle()); text != "" {
			return text
		}
	}
	if f := x.GetFourRowTemplate(); f != nil {
		if text := firstNonEmpty(f.GetContent().GetFallbackLg(), f.GetContent().GetFallbackLc()); text != "" {
			return text
		}
	}
	return ""
}

func classifyContent(core *waE2E.Message, out *classifiedMessage) bool {
	switch {
	case core.GetConversation() != "":
		out.Kind = "text"
		out.Text = optional(core.GetConversation())
		return true
	case core.GetExtendedTextMessage() != nil:
		x := core.GetExtendedTextMessage()
		out.Kind = "text"
		out.Text = optional(x.GetText())
		if !out.ViewOnce {
			out.Link = linkPreview(x)
		}
		out.Context = x.GetContextInfo()
		return true
	case core.GetImageMessage() != nil:
		x := core.GetImageMessage()
		out.Kind = "image"
		w, h := store.MediaDimensions(x.GetWidth(), x.GetHeight())
		out.Media = &store.Media{MIME: x.GetMimetype(), Size: x.GetFileLength(), HasThumb: len(x.GetJPEGThumbnail()) > 0, Width: w, Height: h}
		out.Caption = optional(x.GetCaption())
		out.Context = x.GetContextInfo()
		return true
	case core.GetVideoMessage() != nil:
		x := core.GetVideoMessage()
		out.Kind = "video"
		w, h := store.MediaDimensions(x.GetWidth(), x.GetHeight())
		out.Media = &store.Media{MIME: x.GetMimetype(), Size: x.GetFileLength(), Duration: x.GetSeconds(), HasThumb: len(x.GetJPEGThumbnail()) > 0, Width: w, Height: h}
		out.Caption = optional(x.GetCaption())
		out.Context = x.GetContextInfo()
		return true
	case core.GetPtvMessage() != nil:
		x := core.GetPtvMessage()
		out.Kind = "ptv"
		w, h := store.MediaDimensions(x.GetWidth(), x.GetHeight())
		out.Media = &store.Media{MIME: x.GetMimetype(), Size: x.GetFileLength(), Duration: x.GetSeconds(), HasThumb: len(x.GetJPEGThumbnail()) > 0, Width: w, Height: h}
		out.Caption = optional(x.GetCaption())
		out.Context = x.GetContextInfo()
		return true
	case core.GetAudioMessage() != nil:
		x := core.GetAudioMessage()
		out.Kind = "audio"
		if x.GetPTT() {
			out.Kind = "voice"
		}
		out.Media = &store.Media{MIME: x.GetMimetype(), Size: x.GetFileLength(), Duration: x.GetSeconds(), Waveform: store.NormalizeWaveform(x.GetWaveform())}
		out.Context = x.GetContextInfo()
		return true
	case core.GetDocumentMessage() != nil:
		x := core.GetDocumentMessage()
		out.Kind = "document"
		out.Media = &store.Media{MIME: x.GetMimetype(), Size: x.GetFileLength(), FileName: x.GetFileName(), HasThumb: len(x.GetJPEGThumbnail()) > 0}
		out.Caption = optional(x.GetCaption())
		out.Context = x.GetContextInfo()
		return true
	case core.GetStickerMessage() != nil:
		x := core.GetStickerMessage()
		out.Kind = "sticker"
		w, h := store.MediaDimensions(x.GetWidth(), x.GetHeight())
		out.Media = &store.Media{MIME: x.GetMimetype(), Size: x.GetFileLength(), Width: w, Height: h}
		if audio := x.GetAudioMessage(); audio != nil {
			out.Media.HasSound, out.Media.Duration = true, audio.GetSeconds()
		}
		out.Context = x.GetContextInfo()
		return true
	case core.GetLocationMessage() != nil:
		x := core.GetLocationMessage()
		out.Kind = "location"
		out.Context = x.GetContextInfo()
		return true
	case core.GetLiveLocationMessage() != nil:
		x := core.GetLiveLocationMessage()
		out.Kind = "live_location"
		out.Caption = optional(x.GetCaption())
		out.Context = x.GetContextInfo()
		return true
	case core.GetContactMessage() != nil:
		x := core.GetContactMessage()
		out.Kind = "contact"
		out.Context = x.GetContextInfo()
		return true
	case core.GetContactsArrayMessage() != nil:
		x := core.GetContactsArrayMessage()
		out.Kind = "contact"
		out.Context = x.GetContextInfo()
		return true
	case core.GetGroupInviteMessage() != nil:
		x := core.GetGroupInviteMessage()
		out.Kind = "group_invite"
		out.Caption = optional(firstNonEmpty(x.GetCaption(), x.GetGroupName()))
		out.Context = x.GetContextInfo()
		return true
	case core.GetButtonsMessage() != nil:
		x := core.GetButtonsMessage()
		out.Kind = "text"
		out.Text = optional(firstNonEmpty(x.GetContentText(), x.GetText(), "Botones"))
		out.Context = x.GetContextInfo()
		return true
	case core.GetListMessage() != nil:
		x := core.GetListMessage()
		out.Kind = "text"
		out.Text = optional(firstNonEmpty(x.GetDescription(), x.GetTitle(), "Lista"))
		out.Context = x.GetContextInfo()
		return true
	case core.GetTemplateMessage() != nil:
		x := core.GetTemplateMessage()
		out.Kind = "text"
		out.Text = optional(firstNonEmpty(templateText(x), "Plantilla"))
		out.Context = x.GetContextInfo()
		return true
	case core.GetInteractiveMessage() != nil:
		x := core.GetInteractiveMessage()
		text := firstNonEmpty(x.GetBody().GetText(), x.GetHeader().GetTitle(), x.GetFooter().GetText())
		out.Kind = "text"
		out.Text = optional(firstNonEmpty(text, "Mensaje interactivo"))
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
	case core.GetNewsletterAdminInviteMessage() != nil:
		x := core.GetNewsletterAdminInviteMessage()
		out.Kind = "newsletter_invite"
		out.Caption = optional(firstNonEmpty(x.GetCaption(), x.GetNewsletterName()))
		out.Context = x.GetContextInfo()
		return true
	case core.GetEventMessage() != nil:
		x := core.GetEventMessage()
		out.Kind = "event"
		out.Caption = optional(firstNonEmpty(x.GetName(), x.GetDescription()))
		out.Context = x.GetContextInfo()
		return true
	case core.GetEventInviteMessage() != nil:
		x := core.GetEventInviteMessage()
		out.Kind = "event"
		out.Caption = optional(firstNonEmpty(x.GetCaption(), x.GetEventTitle()))
		out.Context = x.GetContextInfo()
		return true
	}
	if poll := pollCreationMessage(core); poll != nil {
		out.Kind = "poll"
		out.Context = poll.GetContextInfo()
		return true
	}
	return false
}

func finalizePreview(out *classifiedMessage) {
	if out.ViewOnce {
		out.Preview = "Visualización única"
		return
	}
	if out.Text != nil {
		if text := previewText(*out.Text); text != "" {
			out.Preview = text
			return
		}
	}
	if out.Caption != nil {
		if text := previewText(*out.Caption); text != "" {
			out.Preview = text
			return
		}
	}
	if out.Kind == "poll" || out.Kind == "location" || out.Kind == "contact" {
		poll, location, contacts := richFields(out.Core)
		out.Preview = store.PreviewMessage(store.Message{Kind: out.Kind, Poll: poll, Location: location, Contacts: contacts})
		return
	}
	if out.Kind != "" {
		out.Preview = store.KindLabel(out.Kind)
		return
	}
	out.Preview = store.UnsupportedPreview
}

// classifyMessage clasifica una vez el mensaje para vista previa, guardado e historial.
func classifyMessage(m *waE2E.Message) classifiedMessage {
	out := classifiedMessage{Kind: "unsupported", Preview: store.UnsupportedPreview}
	if m == nil {
		out.Ignored = true
		return out
	}
	core := m
	for depth := 0; depth < 8 && core != nil; depth++ {
		if core.GetEditedMessage() != nil {
			out.Core = core
			out.Ignored = true
			out.Kind = ""
			out.Preview = "✏️ Mensaje editado"
			return out
		}
		if core.GetViewOnceMessage() != nil {
			out.ViewOnce = true
			core = core.GetViewOnceMessage().GetMessage()
			continue
		}
		if core.GetViewOnceMessageV2() != nil {
			out.ViewOnce = true
			core = core.GetViewOnceMessageV2().GetMessage()
			continue
		}
		if core.GetViewOnceMessageV2Extension() != nil {
			out.ViewOnce = true
			core = core.GetViewOnceMessageV2Extension().GetMessage()
			continue
		}
		if core.GetDeviceSentMessage() != nil && core.GetDeviceSentMessage().GetMessage() != nil {
			core = core.GetDeviceSentMessage().GetMessage()
			continue
		}
		if wrapper := futureProofInner(core); wrapper != nil {
			core = wrapper.GetMessage()
			continue
		}
		break
	}
	out.Core = core
	if core == nil {
		out.Ignored = true
		if out.ViewOnce {
			out.Preview = "Visualización única"
		}
		return out
	}
	if protocol := core.GetProtocolMessage(); protocol != nil {
		out.Ignored = true
		out.Kind = ""
		if protocol.GetType() == waE2E.ProtocolMessage_MESSAGE_EDIT {
			out.Preview = "✏️ Mensaje editado"
		} else {
			out.Preview = store.UnsupportedPreview
		}
		return out
	}
	if core.GetReactionMessage() != nil {
		out.Ignored = true
		out.Kind = ""
		out.Preview = "Reacción"
		return out
	}
	if classifyContent(core, &out) {
		finalizePreview(&out)
		return out
	}
	if isNonContentOnly(core) {
		out.Ignored = true
		out.Kind = ""
		out.Preview = store.UnsupportedPreview
		return out
	}
	finalizePreview(&out)
	return out
}
