package protocol

import (
	"bytes"
	"encoding/json"
	"github.com/google/uuid"
	"go.mau.fi/whatsmeow/types"
	"unicode/utf8"
)

type Conversation struct {
	ChatJID   string  `json:"chat_jid"`
	Limit     *int    `json:"limit"`
	Before    *string `json:"before"`
	Text      *string `json:"text"`
	ReplyTo   *string `json:"reply_to"`
	ClientID  *string `json:"client_id"`
	MessageID *string `json:"message_id"`
	Emoji     *string `json:"emoji"`
	Typing    *bool   `json:"typing"`
}

func validJID(raw string) bool {
	j, e := types.ParseJID(raw)
	return e == nil && len(j.User) <= 128 && j.Device == 0 && j.String() == raw && ((j.Server == types.DefaultUserServer || j.Server == types.HiddenUserServer) && directJIDUser.MatchString(j.User) || j.Server == types.GroupServer && groupJIDUser.MatchString(j.User))
}
func validID(s string) bool { return len(s) > 0 && len(s) <= 256 }
func parseConversation(cmd string, raw json.RawMessage) (Conversation, bool) {
	var v Conversation
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(&v) != nil || !validJID(v.ChatJID) {
		return v, false
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil {
		return v, false
	}
	switch cmd {
	case "messages_list":
		return v, len(fields) == 3 && v.Limit != nil && *v.Limit >= 1 && *v.Limit <= 100 && (v.Before == nil || len(*v.Before) <= 2048)
	case "send_text":
		if len(fields) != 4 || v.Text == nil || v.ClientID == nil || utf8.RuneCountInString(*v.Text) < 1 || utf8.RuneCountInString(*v.Text) > 65536 || v.ReplyTo != nil && !validID(*v.ReplyTo) {
			return v, false
		}
		id, err := uuid.Parse(*v.ClientID)
		return v, err == nil && id.String() == *v.ClientID
	case "react":
		return v, len(fields) == 3 && v.MessageID != nil && validID(*v.MessageID) && v.Emoji != nil && utf8.RuneCountInString(*v.Emoji) <= 8
	case "set_typing":
		return v, len(fields) == 2 && v.Typing != nil
	case "mark_read", "subscribe_presence":
		return v, len(fields) == 1
	}
	return v, false
}
