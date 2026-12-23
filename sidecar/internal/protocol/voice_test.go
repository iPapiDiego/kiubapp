package protocol

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestVoiceArgumentsRequireWritableChatAndBoundedMetadata(t *testing.T) {
	args := map[string]any{"chat_jid": "123@s.whatsapp.net", "path": "/tmp/test.ogg", "client_id": "a4d278af-4338-4c13-9861-8902f7d0f40e", "reply_to": nil, "seconds": 1, "waveform": make([]int, 64)}
	check := func(want bool) {
		t.Helper()
		raw, err := json.Marshal(args)
		if err != nil {
			t.Fatal(err)
		}
		parsed, ok := parseMedia("send_voice", raw)
		if ok != want {
			t.Fatalf("valid=%v, want %v", ok, want)
		}
		if ok && (parsed.Kind == nil || *parsed.Kind != "audio") {
			t.Fatal("missing audio kind")
		}
	}
	check(true)
	args["chat_jid"] = "123@newsletter"
	check(false)
	args["chat_jid"] = "123@s.whatsapp.net"
	args["seconds"] = 901
	check(false)
	args["seconds"] = 1
	args["waveform"] = make([]int, 63)
	check(false)
	wave := make([]int, 64)
	wave[5] = 101
	args["waveform"] = wave
	check(false)
	args["waveform"] = make([]int, 64)
	args["path"] = "relative.ogg"
	check(false)
	args["path"] = "/tmp/test.ogg"
	args["client_id"] = strings.Repeat("x", 36)
	check(false)
}
