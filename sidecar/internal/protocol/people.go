package protocol

import (
	"bytes"
	"encoding/json"
	"regexp"
	"strings"
)

// Límites de las consultas sobre personas.
const (
	MaxMentionIDs  = 50
	maxSenderLimit = 100
)

var mentionPattern = regexp.MustCompile(`^[0-9]{5,20}$`)

// PeopleArgs son los argumentos de person_info, messages_by_sender y resolve_mentions.
type PeopleArgs struct {
	JID       string   `json:"jid"`
	LocalOnly *bool    `json:"local_only"`
	ChatJID   string   `json:"chat_jid"`
	Sender    string   `json:"sender"`
	Limit     int      `json:"limit"`
	Before    *string  `json:"before"`
	IDs       []string `json:"ids"`
}

// personJID admite solo identificadores de una persona: teléfono o LID.
func personJID(jid string) bool {
	return validWritableJID(jid) && !strings.HasSuffix(jid, "@g.us")
}

func parsePeople(cmd string, raw json.RawMessage) (PeopleArgs, bool) {
	var a PeopleArgs
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(&a) != nil {
		return a, false
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil {
		return a, false
	}
	switch cmd {
	case "person_info":
		_, hasLocal := fields["local_only"]
		return a, len(fields) == 1+receiptFields(a.LocalOnly) && (!hasLocal || a.LocalOnly != nil) && personJID(a.JID)
	case "messages_by_sender":
		return a, len(fields) == 4 && validJID(a.ChatJID) && personJID(a.Sender) && a.Limit >= 1 && a.Limit <= maxSenderLimit && (a.Before == nil || len(*a.Before) <= 2048)
	case "resolve_mentions":
		if len(fields) != 1 || len(a.IDs) == 0 || len(a.IDs) > MaxMentionIDs {
			return a, false
		}
		for _, id := range a.IDs {
			if !mentionPattern.MatchString(id) {
				return a, false
			}
		}
		return a, true
	}
	return a, false
}
