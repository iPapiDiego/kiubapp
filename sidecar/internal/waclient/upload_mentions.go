package waclient

import "go.mau.fi/whatsmeow/proto/waE2E"

// applyMediaMentions conserva la cita existente al agregar destinatarios del pie.
func applyMediaMentions(body *waE2E.Message, mentions []string) {
	var info *waE2E.ContextInfo
	switch {
	case body.GetImageMessage() != nil:
		info = body.GetImageMessage().GetContextInfo()
	case body.GetVideoMessage() != nil:
		info = body.GetVideoMessage().GetContextInfo()
	case body.GetDocumentMessage() != nil:
		info = body.GetDocumentMessage().GetContextInfo()
	default:
		return
	}
	if info == nil {
		info = &waE2E.ContextInfo{}
	}
	info.MentionedJID = append([]string(nil), mentions...)
	attachQuotedContext(body, info)
}
