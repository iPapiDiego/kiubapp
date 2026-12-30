package sync

import "go.mau.fi/whatsmeow/proto/waE2E"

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
