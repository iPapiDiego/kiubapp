package protocol

import "testing"

func TestDiscardFailedValidation(t *testing.T) {
	const id = "a4d278af-4338-4c13-9861-8902f7d0f40e"
	line := func(args string) []byte { return []byte(`{"v":1,"id":"1","cmd":"discard_failed","args":` + args + `}`) }
	if _, err := Parse(line(`{"chat_jid":"123@s.whatsapp.net","client_id":"` + id + `"}`)); err != nil {
		t.Fatal(err)
	}
	for _, args := range []string{
		`{"chat_jid":"123@s.whatsapp.net"}`,
		`{"chat_jid":"123@newsletter","client_id":"` + id + `"}`,
		`{"chat_jid":"123@s.whatsapp.net","client_id":"no"}`,
		`{"chat_jid":"123@s.whatsapp.net","client_id":"` + id + `","text":"x"}`,
	} {
		if _, err := Parse(line(args)); err == nil {
			t.Fatal("accepted", args)
		}
	}
}
