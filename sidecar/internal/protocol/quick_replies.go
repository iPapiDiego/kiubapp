package protocol

import (
	"bytes"
	"encoding/json"

	"whatsapp-app/sidecar/internal/store"
)

// parseQuickReply valida las órdenes de frases rápidas sin exponer su contenido.
func parseQuickReply(cmd string, raw json.RawMessage) (store.QuickReplyInput, []string, bool) {
	var input store.QuickReplyInput
	var ids []string
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil || fields == nil {
		return input, nil, false
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	switch cmd {
	case "quick_reply_save":
		var args struct {
			ID       *string `json:"id"`
			Shortcut string  `json:"shortcut"`
			Text     string  `json:"text"`
		}
		if dec.Decode(&args) != nil || len(fields) < 2 || len(fields) > 3 {
			return input, nil, false
		}
		if rawID, ok := fields["id"]; ok && (args.ID == nil || bytes.Equal(rawID, []byte("null"))) {
			return input, nil, false
		}
		if fields["shortcut"] == nil || fields["text"] == nil {
			return input, nil, false
		}
		if args.ID != nil {
			if !store.ValidQuickReplyID(*args.ID) {
				return input, nil, false
			}
			input.ID = *args.ID
		}
		if !store.ValidQuickReplyShortcut(args.Shortcut) || !store.ValidQuickReplyText(args.Text) {
			return input, nil, false
		}
		input.Shortcut = args.Shortcut
		input.Text = args.Text
		return input, nil, true
	case "quick_reply_delete":
		var args struct {
			ID string `json:"id"`
		}
		if dec.Decode(&args) != nil || len(fields) != 1 || fields["id"] == nil || !store.ValidQuickReplyID(args.ID) {
			return input, nil, false
		}
		input.ID = args.ID
		return input, nil, true
	case "quick_reply_order":
		var args struct {
			IDs *[]string `json:"ids"`
		}
		if dec.Decode(&args) != nil || len(fields) != 1 || args.IDs == nil || len(*args.IDs) > store.MaxQuickReplies {
			return input, nil, false
		}
		seen := make(map[string]bool, len(*args.IDs))
		for _, id := range *args.IDs {
			if !store.ValidQuickReplyID(id) || seen[id] {
				return input, nil, false
			}
			seen[id] = true
		}
		ids = append([]string{}, (*args.IDs)...)
		return input, ids, true
	}
	return input, nil, false
}
