package protocol

import (
	"bytes"
	"encoding/json"
	"math"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"go.mau.fi/whatsmeow/types"
)

// SendArgs reúne los campos validados de los envíos ricos (encuestas, ubicación,
// contactos y stickers) y las consultas de contactos y biblioteca.
type SendArgs struct {
	ChatJID     string
	ClientID    *string
	Question    *string
	Options     []string
	Multiple    *bool
	ReplyTo     *string
	MessageID   *string
	VoteOptions []int
	Latitude    *float64
	Longitude   *float64
	Name        *string
	JIDs        []string
	StickerID   *string
	Saved       *bool
	Path        *string
}

var stickerIDPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)

func canonicalUUID(raw *string) bool {
	if raw == nil {
		return false
	}
	u, err := uuid.Parse(*raw)
	return err == nil && u.String() == *raw
}

func hasFields(fields map[string]json.RawMessage, keys ...string) bool {
	if len(fields) != len(keys) {
		return false
	}
	for _, key := range keys {
		if _, ok := fields[key]; !ok {
			return false
		}
	}
	return true
}

// validPersonJID acepta solo personas: número o LID, nunca grupos ni canales.
func validPersonJID(raw string) bool {
	j, err := types.ParseJID(raw)
	if err != nil || len(j.User) == 0 || len(j.User) > 128 || j.Device != 0 || j.String() != raw {
		return false
	}
	if j.Server != types.DefaultUserServer && j.Server != types.HiddenUserServer {
		return false
	}
	return directJIDUser.MatchString(j.User)
}

func validReplyTo(fields map[string]json.RawMessage, value *string) bool {
	if _, ok := fields["reply_to"]; !ok {
		return false
	}
	return value == nil || validID(*value)
}

func validSendClient(raw *string) bool { return canonicalUUID(raw) }

func parseSendPoll(dec *json.Decoder, fields map[string]json.RawMessage, a SendArgs) (SendArgs, bool) {
	var v struct {
		ChatJID  string    `json:"chat_jid"`
		ClientID *string   `json:"client_id"`
		Question *string   `json:"question"`
		Options  *[]string `json:"options"`
		Multiple *bool     `json:"multiple"`
		ReplyTo  *string   `json:"reply_to"`
	}
	if dec.Decode(&v) != nil || !hasFields(fields, "chat_jid", "client_id", "question", "options", "multiple", "reply_to") ||
		!validWritableJID(v.ChatJID) || !validSendClient(v.ClientID) || v.Question == nil || v.Options == nil || v.Multiple == nil || !validReplyTo(fields, v.ReplyTo) {
		return a, false
	}
	question := strings.TrimSpace(*v.Question)
	if n := utf8.RuneCountInString(question); n < 1 || n > 255 {
		return a, false
	}
	options := *v.Options
	if len(options) < 2 || len(options) > 12 {
		return a, false
	}
	clean := make([]string, 0, len(options))
	for _, raw := range options {
		option := strings.TrimSpace(raw)
		if n := utf8.RuneCountInString(option); n < 1 || n > 100 {
			return a, false
		}
		for _, previous := range clean {
			if strings.EqualFold(previous, option) {
				return a, false
			}
		}
		clean = append(clean, option)
	}
	a.ChatJID, a.ClientID, a.Question, a.Options, a.Multiple, a.ReplyTo = v.ChatJID, v.ClientID, &question, clean, v.Multiple, v.ReplyTo
	return a, true
}

func parseSendVote(dec *json.Decoder, fields map[string]json.RawMessage, a SendArgs) (SendArgs, bool) {
	var v struct {
		ChatJID   string  `json:"chat_jid"`
		MessageID *string `json:"message_id"`
		Options   *[]int  `json:"options"`
	}
	if dec.Decode(&v) != nil || !hasFields(fields, "chat_jid", "message_id", "options") ||
		!validWritableJID(v.ChatJID) || v.MessageID == nil || !validID(*v.MessageID) || v.Options == nil {
		return a, false
	}
	options := *v.Options
	if len(options) > 12 {
		return a, false
	}
	seen := map[int]bool{}
	for _, index := range options {
		if index < 0 || index > 11 || seen[index] {
			return a, false
		}
		seen[index] = true
	}
	a.ChatJID, a.MessageID, a.VoteOptions = v.ChatJID, v.MessageID, append([]int{}, options...)
	return a, true
}

func parseSendLocation(dec *json.Decoder, fields map[string]json.RawMessage, a SendArgs) (SendArgs, bool) {
	var v struct {
		ChatJID   string   `json:"chat_jid"`
		ClientID  *string  `json:"client_id"`
		Latitude  *float64 `json:"latitude"`
		Longitude *float64 `json:"longitude"`
		Name      *string  `json:"name"`
		ReplyTo   *string  `json:"reply_to"`
	}
	if dec.Decode(&v) != nil || !hasFields(fields, "chat_jid", "client_id", "latitude", "longitude", "name", "reply_to") ||
		!validWritableJID(v.ChatJID) || !validSendClient(v.ClientID) || v.Latitude == nil || v.Longitude == nil || !validReplyTo(fields, v.ReplyTo) {
		return a, false
	}
	lat, lng := *v.Latitude, *v.Longitude
	if math.IsNaN(lat) || math.IsNaN(lng) || math.IsInf(lat, 0) || math.IsInf(lng, 0) || lat < -90 || lat > 90 || lng < -180 || lng > 180 {
		return a, false
	}
	var name *string
	if v.Name != nil {
		clean := strings.TrimSpace(*v.Name)
		if utf8.RuneCountInString(clean) > 100 {
			return a, false
		}
		name = &clean
	}
	a.ChatJID, a.ClientID, a.Latitude, a.Longitude, a.Name, a.ReplyTo = v.ChatJID, v.ClientID, v.Latitude, v.Longitude, name, v.ReplyTo
	return a, true
}

func parsePeopleList(raw *[]string) ([]string, bool) {
	if raw == nil {
		return nil, false
	}
	jids := *raw
	if len(jids) < 1 || len(jids) > 10 {
		return nil, false
	}
	seen := map[string]bool{}
	for _, jid := range jids {
		if !validPersonJID(jid) || seen[jid] {
			return nil, false
		}
		seen[jid] = true
	}
	return append([]string{}, jids...), true
}

func parseSendContacts(dec *json.Decoder, fields map[string]json.RawMessage, a SendArgs) (SendArgs, bool) {
	var v struct {
		ChatJID  string    `json:"chat_jid"`
		ClientID *string   `json:"client_id"`
		JIDs     *[]string `json:"jids"`
		ReplyTo  *string   `json:"reply_to"`
	}
	if dec.Decode(&v) != nil || !hasFields(fields, "chat_jid", "client_id", "jids", "reply_to") ||
		!validWritableJID(v.ChatJID) || !validSendClient(v.ClientID) || !validReplyTo(fields, v.ReplyTo) {
		return a, false
	}
	jids, ok := parsePeopleList(v.JIDs)
	if !ok {
		return a, false
	}
	a.ChatJID, a.ClientID, a.JIDs, a.ReplyTo = v.ChatJID, v.ClientID, jids, v.ReplyTo
	return a, true
}

func parseContactsPreview(dec *json.Decoder, fields map[string]json.RawMessage, a SendArgs) (SendArgs, bool) {
	var v struct {
		JIDs *[]string `json:"jids"`
	}
	if dec.Decode(&v) != nil || !hasFields(fields, "jids") {
		return a, false
	}
	jids, ok := parsePeopleList(v.JIDs)
	if !ok {
		return a, false
	}
	a.JIDs = jids
	return a, true
}

func parseStickerSend(dec *json.Decoder, fields map[string]json.RawMessage, a SendArgs) (SendArgs, bool) {
	var v struct {
		ChatJID   string  `json:"chat_jid"`
		ClientID  *string `json:"client_id"`
		StickerID *string `json:"sticker_id"`
		ReplyTo   *string `json:"reply_to"`
	}
	if dec.Decode(&v) != nil || !hasFields(fields, "chat_jid", "client_id", "sticker_id", "reply_to") ||
		!validWritableJID(v.ChatJID) || !validSendClient(v.ClientID) || v.StickerID == nil ||
		!stickerIDPattern.MatchString(*v.StickerID) || !validReplyTo(fields, v.ReplyTo) {
		return a, false
	}
	a.ChatJID, a.ClientID, a.StickerID, a.ReplyTo = v.ChatJID, v.ClientID, v.StickerID, v.ReplyTo
	return a, true
}

func parseSend(cmd string, raw json.RawMessage) (SendArgs, bool) {
	var a SendArgs
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil || fields == nil {
		return a, false
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	switch cmd {
	case "send_poll":
		return parseSendPoll(dec, fields, a)
	case "vote_poll":
		return parseSendVote(dec, fields, a)
	case "send_location":
		return parseSendLocation(dec, fields, a)
	case "send_contacts":
		return parseSendContacts(dec, fields, a)
	case "contacts_preview":
		return parseContactsPreview(dec, fields, a)
	case "send_sticker":
		return parseStickerSend(dec, fields, a)
	case "sticker_list":
		return a, len(fields) == 0
	case "sticker_open", "sticker_import":
		return parseStickerSingle(cmd, dec, fields, a)
	case "sticker_set_saved":
		var v struct {
			StickerID *string `json:"sticker_id"`
			Saved     *bool   `json:"saved"`
		}
		if dec.Decode(&v) != nil || !hasFields(fields, "sticker_id", "saved") || v.StickerID == nil ||
			!stickerIDPattern.MatchString(*v.StickerID) || v.Saved == nil {
			return a, false
		}
		a.StickerID, a.Saved = v.StickerID, v.Saved
		return a, true
	case "sticker_save_message":
		var v struct {
			ChatJID   string  `json:"chat_jid"`
			MessageID *string `json:"message_id"`
		}
		if dec.Decode(&v) != nil || !hasFields(fields, "chat_jid", "message_id") || !validWritableJID(v.ChatJID) ||
			v.MessageID == nil || !validID(*v.MessageID) {
			return a, false
		}
		a.ChatJID, a.MessageID = v.ChatJID, v.MessageID
		return a, true
	case "retry_message":
		var v struct {
			ChatJID  string  `json:"chat_jid"`
			ClientID *string `json:"client_id"`
		}
		if dec.Decode(&v) != nil || !hasFields(fields, "chat_jid", "client_id") || !validWritableJID(v.ChatJID) || !validSendClient(v.ClientID) {
			return a, false
		}
		a.ChatJID, a.ClientID = v.ChatJID, v.ClientID
		return a, true
	}
	return a, false
}

func parseStickerSingle(cmd string, dec *json.Decoder, fields map[string]json.RawMessage, a SendArgs) (SendArgs, bool) {
	if cmd == "sticker_open" {
		var v struct {
			StickerID *string `json:"sticker_id"`
		}
		if dec.Decode(&v) != nil || !hasFields(fields, "sticker_id") || v.StickerID == nil || !stickerIDPattern.MatchString(*v.StickerID) {
			return a, false
		}
		a.StickerID = v.StickerID
		return a, true
	}
	var v struct {
		Path *string `json:"path"`
	}
	if dec.Decode(&v) != nil || !hasFields(fields, "path") || v.Path == nil || len(*v.Path) < 1 || len(*v.Path) > 4096 || !strings.HasPrefix(*v.Path, "/") {
		return a, false
	}
	a.Path = v.Path
	return a, true
}
