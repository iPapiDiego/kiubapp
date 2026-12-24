package protocol

import (
	"bytes"
	"encoding/json"
	"strings"
	"unicode/utf8"
)

// ActionArgs son los argumentos de las acciones sobre un mensaje: editar,
// eliminar, fijar, su información y los permisos del chat.
type ActionArgs struct {
	ChatJID      string `json:"chat_jid"`
	MessageID    string `json:"message_id"`
	Text         string `json:"text"`
	Scope        string `json:"scope"`
	DurationS    *int   `json:"duration_s"`
	ReadReceipts *bool  `json:"read_receipts"`
}

// parseAction exige exactamente los campos de cada orden.
func parseAction(cmd string, raw json.RawMessage) (ActionArgs, bool) {
	var a ActionArgs
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	var fields map[string]json.RawMessage
	if d.Decode(&a) != nil || json.Unmarshal(raw, &fields) != nil {
		return a, false
	}
	// Los canales y la difusión solo admiten consultar de dónde sale un reenvío.
	valid := validWritableJID(a.ChatJID)
	if cmd == "forward_limit" {
		valid = validJID(a.ChatJID)
	}
	if !valid || cmd != "chat_permissions" && !validID(a.MessageID) {
		return a, false
	}
	switch cmd {
	case "chat_permissions":
		return a, len(fields) == 1
	case "forward_limit":
		return a, len(fields) == 2
	case "edit_message":
		text := strings.TrimSpace(a.Text)
		return a, len(fields) == 3 && text != "" && utf8.ValidString(a.Text) && utf8.RuneCountInString(a.Text) <= 65536
	case "delete_message":
		return a, len(fields) == 3 && (a.Scope == "me" || a.Scope == "everyone")
	case "pin_message":
		if len(fields) != 3 || a.DurationS == nil {
			return a, false
		}
		// 0 quita el fijado; el resto son 24 h y 7 días. whatsmeow no enumera
		// duraciones, así que no se manda ninguna sin confirmar.
		switch *a.DurationS {
		case 0, 86400, 604800:
			return a, true
		}
		return a, false
	case "message_info":
		return a, len(fields) == 3 && a.ReadReceipts != nil
	}
	return a, false
}
