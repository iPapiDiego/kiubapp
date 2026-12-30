package protocol

import (
	"bytes"
	"encoding/json"
	"io"
	"unicode/utf8"
)

// NewChatArgs describes a local contact listing or one explicitly requested lookup.
type NewChatArgs struct {
	Action string `json:"action"`
	Input  string `json:"input,omitempty"`
}

func parseNewChat(raw json.RawMessage) (NewChatArgs, bool) {
	var a NewChatArgs
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if dec.Decode(&a) != nil || dec.Decode(new(any)) != io.EOF {
		return a, false
	}
	if a.Action == "contacts" {
		return a, a.Input == ""
	}
	if a.Action != "prepare" && a.Action != "lookup" {
		return a, false
	}
	return a, utf8.ValidString(a.Input) && len(a.Input) > 0 && len(a.Input) <= 2048
}
