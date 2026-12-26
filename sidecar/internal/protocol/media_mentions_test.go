package protocol

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestMediaCaptionMentionsValidated(t *testing.T) {
	base := map[string]any{"chat_jid": "123@g.us", "path": "/synthetic.pdf", "kind": "document", "caption": "hola @12345", "reply_to": nil, "client_id": "a4d278af-4338-4c13-9861-8902f7d0f40e", "mentions": []string{"12345@s.whatsapp.net"}}
	check := func(want bool) {
		raw, _ := json.Marshal(base)
		_, ok := parseMedia("send_media", raw)
		if ok != want {
			t.Fatalf("accepted=%v", ok)
		}
	}
	check(true)
	base["chat_jid"] = "123@s.whatsapp.net"
	check(false)
	base["chat_jid"] = "123@g.us"
	base["mentions"] = []string{strings.Repeat("1", 21) + "@s.whatsapp.net"}
	check(false)
	many := make([]string, 51)
	for i := range many {
		many[i] = "12345@s.whatsapp.net"
	}
	base["mentions"] = many
	check(false)
	base["mentions"] = []string{"12345@s.whatsapp.net"}
	base["kind"] = "audio"
	check(false)
}
