package protocol

import (
	"bytes"
	"encoding/json"
	"github.com/google/uuid"
	"strings"
	"unicode/utf8"
)

type MediaArgs struct {
	ChatJID   *string  `json:"chat_jid"`
	MessageID *string  `json:"message_id"`
	Path      *string  `json:"path"`
	Kind      *string  `json:"kind"`
	Caption   *string  `json:"caption"`
	ReplyTo   *string  `json:"reply_to"`
	ClientID  *string  `json:"client_id"`
	Mentions  []string `json:"mentions,omitempty"`
	Kinds     []string `json:"kinds"`
	Before    *string  `json:"before"`
	Limit     *int     `json:"limit"`
	Starred   *bool    `json:"starred"`
	Seconds   *uint32  `json:"seconds"`
	Waveform  []uint8  `json:"waveform"`
	// Sound pide el audio de un sticker en lugar de su imagen (media_download).
	Sound *bool `json:"sound"`
}

func parseMedia(cmd string, raw json.RawMessage) (MediaArgs, bool) {
	var a MediaArgs
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(&a) != nil {
		return a, false
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil {
		return a, false
	}
	allowed := map[string][]string{
		"message_thumb": {"chat_jid", "message_id"}, "media_download": {"chat_jid", "message_id", "sound"},
		"star":         {"chat_jid", "message_id", "starred"},
		"send_media":   {"chat_jid", "path", "kind", "caption", "reply_to", "client_id", "mentions"},
		"send_voice":   {"chat_jid", "path", "reply_to", "client_id", "seconds", "waveform"},
		"starred_list": {"limit", "before", "chat_jid"}, "gallery_list": {"kinds", "chat_jid", "limit", "before"},
	}
	for key := range fields {
		found := false
		for _, name := range allowed[cmd] {
			if key == name {
				found = true
				break
			}
		}
		if !found {
			return a, false
		}
	}
	readChat := a.ChatJID != nil && validJID(*a.ChatJID)
	writeChat := a.ChatJID != nil && validWritableJID(*a.ChatJID)
	id := a.MessageID != nil && validID(*a.MessageID)
	switch cmd {
	case "message_thumb":
		return a, len(fields) == 2 && readChat && id
	case "media_download":
		_, sound := fields["sound"]
		return a, readChat && id && (len(fields) == 2 || len(fields) == 3 && sound && a.Sound != nil)
	case "star":
		return a, len(fields) == 3 && writeChat && id && a.Starred != nil
	case "send_media":
		if _, ok := fields["seconds"]; ok {
			return a, false
		}
		if _, ok := fields["waveform"]; ok {
			return a, false
		}
		if len(fields) != 6+mentionFields(fields) || !writeChat || a.Path == nil || len(*a.Path) > 4096 || !strings.HasPrefix(*a.Path, "/") || a.Kind == nil || a.ClientID == nil || a.Caption != nil && utf8.RuneCountInString(*a.Caption) > 65536 || a.ReplyTo != nil && !validID(*a.ReplyTo) {
			return a, false
		}
		if *a.Kind != "image" && *a.Kind != "video" && *a.Kind != "audio" && *a.Kind != "document" {
			return a, false
		}
		if !validSendMentions(*a.ChatJID, a.Mentions) || len(a.Mentions) > 0 && *a.Kind == "audio" {
			return a, false
		}
		u, err := uuid.Parse(*a.ClientID)
		return a, err == nil && u.String() == *a.ClientID
	case "send_voice":
		for _, key := range []string{"chat_jid", "path", "client_id", "reply_to", "seconds", "waveform"} {
			if _, ok := fields[key]; !ok {
				return a, false
			}
		}
		if len(fields) != 6 || !writeChat || a.Path == nil || len(*a.Path) > 4096 || !strings.HasPrefix(*a.Path, "/") || a.ClientID == nil || a.ReplyTo != nil && !validID(*a.ReplyTo) || a.Seconds == nil || *a.Seconds < 1 || *a.Seconds > 900 || len(a.Waveform) != 64 {
			return a, false
		}
		for _, value := range a.Waveform {
			if value > 100 {
				return a, false
			}
		}
		u, err := uuid.Parse(*a.ClientID)
		if err != nil || u.String() != *a.ClientID {
			return a, false
		}
		kind := "audio"
		a.Kind = &kind
		return a, true
	case "starred_list", "gallery_list":
		if a.Limit == nil || *a.Limit < 1 || *a.Limit > 100 || a.Before != nil && len(*a.Before) > 2048 {
			return a, false
		}
		if cmd == "starred_list" {
			_, scoped := fields["chat_jid"]
			return a, (len(fields) == 2 && !scoped) || (len(fields) == 3 && scoped && (a.ChatJID == nil || readChat))
		}
		if len(fields) != 4 || a.Kinds == nil || len(a.Kinds) == 0 || len(a.Kinds) > 6 || a.ChatJID != nil && !readChat {
			return a, false
		}
		seen := map[string]bool{}
		for _, k := range a.Kinds {
			if seen[k] || k != "image" && k != "video" && k != "audio" && k != "voice" && k != "document" && k != "sticker" {
				return a, false
			}
			seen[k] = true
		}
		return a, true
	}
	return a, false
}
