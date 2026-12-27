package protocol

import (
	"bytes"
	"encoding/json"
)

// ChatArgs son los argumentos de las órdenes chat_action, chat_info y chat_avatar_full.
type ChatArgs struct {
	ChatJID   string  `json:"chat_jid"`
	LocalOnly *bool   `json:"local_only"`
	Action    string  `json:"action"`
	DurationS *uint32 `json:"duration_s"`
	// ReadReceipts solo acompaña a mark_read; ausente equivale a activadas.
	ReadReceipts *bool `json:"read_receipts"`
}

// Duraciones de silencio admitidas; nil significa siempre.
const (
	MuteEightHours uint32 = 28800
	MuteOneWeek    uint32 = 604800
)

func parseChat(cmd string, raw json.RawMessage) (ChatArgs, bool) {
	var a ChatArgs
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(&a) != nil {
		return a, false
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil {
		return a, false
	}
	if _, ok := fields["chat_jid"]; !ok {
		return a, false
	}
	if cmd == "chat_info" {
		_, hasLocal := fields["local_only"]
		return a, len(fields) == 1+receiptFields(a.LocalOnly) && (!hasLocal || a.LocalOnly != nil) && validJID(a.ChatJID)
	}
	if cmd != "chat_action" {
		return a, len(fields) == 1 && validJID(a.ChatJID)
	}
	if _, ok := fields["duration_s"]; !ok || len(fields) != 3+receiptFields(a.ReadReceipts) || a.ReadReceipts != nil && a.Action != "mark_read" || !validWritableJID(a.ChatJID) {
		return a, false
	}
	switch a.Action {
	case "mute":
		return a, a.DurationS == nil || *a.DurationS == MuteEightHours || *a.DurationS == MuteOneWeek
	case "unmute", "pin", "unpin", "archive", "unarchive", "mark_read", "mark_unread":
		return a, a.DurationS == nil
	}
	return a, false
}
