package protocol

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestNewChatLongLinkText(t *testing.T) {
	args, _ := json.Marshal(map[string]string{"action": "lookup", "input": "https://wa.me/51999111222?text=" + strings.Repeat("a", 300)})
	line, _ := json.Marshal(map[string]any{"v": 1, "id": "1", "cmd": "new_chat", "args": json.RawMessage(args)})
	if _, err := Parse(line); err != nil {
		t.Fatal(err)
	}
}
