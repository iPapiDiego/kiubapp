package protocol

import (
	"bytes"
	"encoding/json"
	"github.com/google/uuid"
	"go.mau.fi/whatsmeow/types"
	"strings"
	"unicode/utf8"
)

type Conversation struct {
	LinkPreviewToken *string `json:"link_preview_token,omitempty"`
	ChatJID          string  `json:"chat_jid"`
	Limit            *int    `json:"limit"`
	Before           *string `json:"before"`
	Text             *string `json:"text"`
	ReplyTo          *string `json:"reply_to"`
	ClientID         *string `json:"client_id"`
	MessageID        *string `json:"message_id"`
	Emoji            *string `json:"emoji"`
	Typing           *bool   `json:"typing"`
	Available        *bool   `json:"available"`
	// ReplyChatJID es el grupo del mensaje citado al responder en privado (send_text).
	ReplyChatJID *string `json:"reply_chat_jid"`
	// Mentions son los JID mencionados al escribir en un grupo; ausente equivale a ninguno.
	Mentions []string `json:"mentions"`
	// ReadReceipts solo viaja en mark_read; ausente equivale a activadas.
	ReadReceipts *bool `json:"read_receipts"`
}

func validJIDWith(raw string, writable bool) bool {
	j, e := types.ParseJID(raw)
	if e != nil || len(j.User) == 0 || len(j.User) > 128 || j.Device != 0 || j.String() != raw {
		return false
	}
	switch j.Server {
	case types.DefaultUserServer, types.HiddenUserServer:
		return directJIDUser.MatchString(j.User)
	case types.GroupServer:
		return groupJIDUser.MatchString(j.User)
	case types.NewsletterServer, types.BroadcastServer:
		return !writable && directJIDUser.MatchString(j.User)
	}
	return false
}

// validJID accepts direct, LID, group, channel and broadcast identifiers for read commands.
func validJID(raw string) bool { return validJIDWith(raw, false) }

// validWritableJID limits writes to direct, LID and group chats.
func validWritableJID(raw string) bool { return validJIDWith(raw, true) }

// receiptFields cuenta el campo opcional read_receipts; un null no se admite.
func receiptFields(readReceipts *bool) int {
	if readReceipts == nil {
		return 0
	}
	return 1
}

// replyChatFields cuenta reply_chat_jid solo si es una cita privada bien formada:
// un grupo citado desde el chat de una persona. Cualquier otra forma sobra.
func replyChatFields(v Conversation) int {
	if v.ReplyChatJID == nil || v.ReplyTo == nil || !validWritableJID(*v.ReplyChatJID) ||
		!strings.HasSuffix(*v.ReplyChatJID, "@g.us") || !personJID(v.ChatJID) {
		return 0
	}
	return 1
}

// mentionFields cuenta el campo opcional mentions cuando viaja en el JSON.
func mentionFields(fields map[string]json.RawMessage) int {
	if _, ok := fields["mentions"]; ok {
		return 1
	}
	return 0
}

// validMentionJID limita cada mención a una persona real: teléfono o LID, nunca un grupo.
func validMentionJID(raw string) bool {
	if !personJID(raw) {
		return false
	}
	jid, err := types.ParseJID(raw)
	return err == nil && mentionPattern.MatchString(jid.User)
}

// validSendMentions exige que las menciones solo viajen a grupos y con un tope razonable.
func validSendMentions(chatJID string, mentions []string) bool {
	if len(mentions) == 0 {
		return true
	}
	if !strings.HasSuffix(chatJID, "@g.us") || len(mentions) > MaxMentionIDs {
		return false
	}
	for _, raw := range mentions {
		if !validMentionJID(raw) {
			return false
		}
	}
	return true
}

func validID(s string) bool { return len(s) > 0 && len(s) <= 256 }
func parseConversation(cmd string, raw json.RawMessage) (Conversation, bool) {
	var v Conversation
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(&v) != nil {
		return v, false
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil {
		return v, false
	}
	read := validJID(v.ChatJID)
	write := validWritableJID(v.ChatJID)
	switch cmd {
	case "messages_list":
		return v, read && len(fields) == 3 && v.Limit != nil && *v.Limit >= 1 && *v.Limit <= 100 && (v.Before == nil || len(*v.Before) <= 2048)
	case "discard_failed", "attachment_lookup":
		if !write || len(fields) != 2 || v.ClientID == nil {
			return v, false
		}
		id, err := uuid.Parse(*v.ClientID)
		return v, err == nil && id.String() == *v.ClientID
	case "messages_search":
		if v.Text == nil {
			return v, false
		}
		trimmed := strings.TrimSpace(*v.Text)
		v.Text = &trimmed
		return v, read && len(fields) == 4 && v.Limit != nil && *v.Limit >= 1 && *v.Limit <= 100 && utf8.RuneCountInString(trimmed) >= 2 && utf8.RuneCountInString(trimmed) <= 100 && (v.Before == nil || len(*v.Before) <= 2048)
	case "messages_around":
		return v, read && len(fields) == 3 && v.Limit != nil && *v.Limit >= 1 && *v.Limit <= 100 && v.MessageID != nil && validID(*v.MessageID)
	case "messages_older":
		return v, read && len(fields) == 1
	case "mark_read":
		return v, read && len(fields) == 1+receiptFields(v.ReadReceipts)
	case "send_text":
		extra := 0
		if _, present := fields["link_preview_token"]; present {
			if v.LinkPreviewToken == nil {
				return v, false
			}
			id, err := uuid.Parse(*v.LinkPreviewToken)
			if err != nil || id.String() != *v.LinkPreviewToken {
				return v, false
			}
			extra = 1
		}
		if !write || len(fields) != 4+replyChatFields(v)+mentionFields(fields)+extra || v.Text == nil || v.ClientID == nil || utf8.RuneCountInString(*v.Text) < 1 || utf8.RuneCountInString(*v.Text) > 65536 || v.ReplyTo != nil && !validID(*v.ReplyTo) || !validSendMentions(v.ChatJID, v.Mentions) {
			return v, false
		}
		id, err := uuid.Parse(*v.ClientID)
		return v, err == nil && id.String() == *v.ClientID
	case "react":
		return v, write && len(fields) == 3 && v.MessageID != nil && validID(*v.MessageID) && v.Emoji != nil && utf8.RuneCountInString(*v.Emoji) <= 8
	case "set_typing":
		return v, write && len(fields) == 2 && v.Typing != nil
	case "subscribe_presence":
		return v, write && len(fields) == 1
	case "set_presence":
		return v, len(fields) == 1 && v.Available != nil
	}
	return v, false
}
