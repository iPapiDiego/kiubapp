package protocol

import (
	"bytes"
	"encoding/json"
	"github.com/google/uuid"
	"regexp"
	"strings"
	"unicode/utf8"
)

type F5Args struct {
	LocalOnly  *bool   `json:"local_only"`
	Name       *string `json:"name"`
	About      *string `json:"about"`
	JID        *string `json:"jid"`
	ID         *string `json:"id"`
	Text       *string `json:"text"`
	Background *string `json:"background"`
	ClientID   *string `json:"client_id"`
	CallID     *string `json:"call_id"`
	Before     *string `json:"before"`
	Limit      *int    `json:"limit"`
	Path       *string `json:"path"`
	Caption    *string `json:"caption"`
	// ReadReceipts solo viaja en status_seen; ausente equivale a activadas.
	ReadReceipts *bool `json:"read_receipts"`
}

var colorPattern = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

func parseF5(cmd string, raw json.RawMessage) (F5Args, bool) {
	var a F5Args
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(&a) != nil {
		return a, false
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil {
		return a, false
	}
	jid := a.JID != nil && validJID(*a.JID)
	writeJid := a.JID != nil && validWritableJID(*a.JID)
	id := a.ID != nil && validID(*a.ID)
	client := false
	if a.ClientID != nil {
		u, err := uuid.Parse(*a.ClientID)
		client = err == nil && u.String() == *a.ClientID
	}
	switch cmd {
	case "communities_list":
		_, hasLocal := fields["local_only"]
		return a, len(fields) == receiptFields(a.LocalOnly) && (!hasLocal || a.LocalOnly != nil)
	case "profile_get", "profile_qr", "profile_qr_revoke", "statuses_list", "profile_set_photo":
		return a, len(fields) == 0
	case "profile_set_name":
		return a, len(fields) == 1 && a.Name != nil && utf8.RuneCountInString(*a.Name) >= 1 && utf8.RuneCountInString(*a.Name) <= 25
	case "profile_set_about":
		return a, len(fields) == 1 && a.About != nil && utf8.RuneCountInString(*a.About) <= 139
	case "status_seen":
		return a, len(fields) == 2+receiptFields(a.ReadReceipts) && jid && id
	case "status_reply":
		return a, len(fields) == 4 && writeJid && id && client && a.Text != nil && utf8.RuneCountInString(*a.Text) >= 1 && utf8.RuneCountInString(*a.Text) <= 65536
	case "status_post_text":
		return a, len(fields) == 3 && client && a.Text != nil && utf8.RuneCountInString(*a.Text) >= 1 && utf8.RuneCountInString(*a.Text) <= 700 && a.Background != nil && colorPattern.MatchString(*a.Background)
	case "status_post_photo":
		_, hasPath := fields["path"]
		_, hasCaption := fields["caption"]
		_, hasClient := fields["client_id"]
		return a, len(fields) == 3 && hasPath && hasCaption && hasClient && client && a.Path != nil && len(*a.Path) >= 1 && len(*a.Path) <= 4096 && strings.HasPrefix(*a.Path, "/") && (a.Caption == nil || utf8.RuneCountInString(*a.Caption) <= 700)
	case "status_privacy":
		return a, len(fields) == 0
	case "status_delete":
		return a, len(fields) == 1 && a.ID != nil && validID(*a.ID)
	case "calls_list":
		return a, len(fields) == 2 && a.Limit != nil && *a.Limit >= 1 && *a.Limit <= 100 && (a.Before == nil || len(*a.Before) <= 2048)
	case "calls_chat":
		return a, len(fields) == 1 && jid
	case "call_reject":
		return a, len(fields) == 1 && a.CallID != nil && validID(*a.CallID)
	}
	return a, false
}
