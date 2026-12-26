package protocol

import (
	"bytes"
	"encoding/json"
	"unicode/utf8"

	"whatsapp-app/sidecar/internal/store"
)

func parseDraft(cmd string, raw json.RawMessage) (store.Draft, bool) {
	var d store.Draft
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil {
		return d, false
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&d) != nil || !validJID(d.ChatJID) {
		return d, false
	}
	if cmd != "draft_put" {
		return d, len(fields) == 1
	}
	return d, len(fields) == 3 && fields["text"] != nil && fields["mentions"] != nil && !bytes.Equal(fields["mentions"], []byte("null")) && utf8.RuneCountInString(d.Text) <= 65536 && len(d.Mentions) <= 50
}
