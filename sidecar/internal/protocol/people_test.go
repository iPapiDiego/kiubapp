package protocol

import (
	"encoding/json"
	"testing"
)

func TestParsePeople(t *testing.T) {
	ok := map[string]string{
		"person_info":        `{"jid":"34611000001@s.whatsapp.net"}`,
		"messages_by_sender": `{"chat_jid":"123@g.us","sender":"9000@lid","limit":50,"before":null}`,
		"resolve_mentions":   `{"ids":["34611000001"]}`,
	}
	for cmd, raw := range ok {
		if _, valid := parsePeople(cmd, json.RawMessage(raw)); !valid {
			t.Fatalf("%s rechazado", cmd)
		}
	}
	bad := map[string]string{
		"person_info":        `{"jid":"123@g.us"}`,
		"messages_by_sender": `{"chat_jid":"123@g.us","sender":"9000@lid","limit":101,"before":null}`,
		"resolve_mentions":   `{"ids":["abc"]}`,
	}
	for cmd, raw := range bad {
		if _, valid := parsePeople(cmd, json.RawMessage(raw)); valid {
			t.Fatalf("%s admitido", cmd)
		}
	}
}
