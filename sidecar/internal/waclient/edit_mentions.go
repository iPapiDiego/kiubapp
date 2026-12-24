package waclient

import (
	"regexp"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

// En el texto, una mención es «@» seguido del usuario de su JID.
var mentionToken = regexp.MustCompile(`@(\d{5,20})`)

// mentionsOf son las menciones guardadas con el mensaje o, en un pie, las de su archivo.
func mentionsOf(m store.Message, source *waE2E.Message) []string {
	if len(m.Mentions) > 0 {
		return m.Mentions
	}
	if x := source.GetImageMessage(); x != nil {
		return x.GetContextInfo().GetMentionedJID()
	}
	if x := source.GetVideoMessage(); x != nil {
		return x.GetContextInfo().GetMentionedJID()
	}
	return source.GetExtendedTextMessage().GetContextInfo().GetMentionedJID()
}

// keptMentions conserva las menciones originales que siguen en el texto; no inventa otras.
func keptMentions(text string, mentioned []string) []string {
	present := map[string]bool{}
	for _, match := range mentionToken.FindAllStringSubmatch(text, -1) {
		present[match[1]] = true
	}
	var out []string
	for _, raw := range mentioned {
		if jid, err := types.ParseJID(raw); err == nil && present[jid.User] {
			out = append(out, raw)
		}
	}
	return out
}

// mentionContext copia el contexto con exactamente esas menciones.
func mentionContext(info *waE2E.ContextInfo, mentions []string) *waE2E.ContextInfo {
	if info == nil {
		if len(mentions) == 0 {
			return nil
		}
		return &waE2E.ContextInfo{MentionedJID: mentions}
	}
	copied := proto.Clone(info).(*waE2E.ContextInfo)
	copied.MentionedJID = mentions
	return copied
}

// withMentions convierte el texto simple en extendido si tiene que llevar menciones.
func withMentions(body *waE2E.Message, mentions []string) *waE2E.Message {
	if len(mentions) == 0 {
		return body
	}
	if body.ExtendedTextMessage == nil {
		body = &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: body.Conversation}}
	}
	body.ExtendedTextMessage.ContextInfo = mentionContext(body.ExtendedTextMessage.ContextInfo, mentions)
	return body
}
