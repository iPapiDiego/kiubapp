package protocol

import (
	"bytes"
	"encoding/json"

	"github.com/google/uuid"
)

// ForwardArgs son los argumentos de forward_message: un solo destino por orden.
type ForwardArgs struct {
	ChatJID   string `json:"chat_jid"`
	MessageID string `json:"message_id"`
	ToJID     string `json:"to_jid"`
	ClientID  string `json:"client_id"`
	// BatchID agrupa los destinos de un mismo envío: lo «reenviado muchas veces»
	// solo puede ir a uno.
	BatchID string `json:"batch_id"`
}

// parseForward admite como destino solo personas y grupos: nunca canales,
// difusión ni estados. forward_blocked no lleva argumentos.
func parseForward(cmd string, raw json.RawMessage) (ForwardArgs, bool) {
	var a ForwardArgs
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(&a) != nil {
		return a, false
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil {
		return a, false
	}
	if cmd == "forward_blocked" {
		return a, len(fields) == 0
	}
	expected := 4
	if _, batched := fields["batch_id"]; batched {
		batch, err := uuid.Parse(a.BatchID)
		if err != nil || batch.String() != a.BatchID {
			return a, false
		}
		expected++
	}
	if len(fields) != expected || !validJID(a.ChatJID) || !validWritableJID(a.ToJID) || !validID(a.MessageID) {
		return a, false
	}
	id, err := uuid.Parse(a.ClientID)
	return a, err == nil && id.String() == a.ClientID
}
