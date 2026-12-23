package protocol

import "testing"

func TestChatActionArguments(t *testing.T) {
	parse := func(cmd, args string) bool {
		_, err := Parse([]byte(`{"v":1,"id":"a","cmd":"` + cmd + `","args":` + args + `}`))
		return err == nil
	}
	for _, args := range []string{
		`{"chat_jid":"123@s.whatsapp.net","action":"mute","duration_s":28800}`,
		`{"chat_jid":"123@lid","action":"mute","duration_s":604800}`,
		`{"chat_jid":"123@g.us","action":"mute","duration_s":null}`,
		`{"chat_jid":"123@g.us","action":"mark_unread","duration_s":null}`,
	} {
		if !parse("chat_action", args) {
			t.Fatal("rejected", args)
		}
	}
	for _, args := range []string{
		`{"chat_jid":"123@s.whatsapp.net","action":"mute","duration_s":1}`,
		`{"chat_jid":"123@s.whatsapp.net","action":"pin","duration_s":28800}`,
		`{"chat_jid":"123@s.whatsapp.net","action":"delete","duration_s":null}`,
		`{"chat_jid":"123@newsletter","action":"pin","duration_s":null}`,
		`{"chat_jid":"123@s.whatsapp.net","action":"pin"}`,
		`{"chat_jid":"x","action":"pin","duration_s":null}`,
	} {
		if parse("chat_action", args) {
			t.Fatal("accepted", args)
		}
	}
	for _, cmd := range []string{"chat_info", "chat_avatar_full"} {
		if !parse(cmd, `{"chat_jid":"123@newsletter"}`) || parse(cmd, `{"chat_jid":"x"}`) || parse(cmd, `{}`) {
			t.Fatal("validation", cmd)
		}
	}
	if !parse("starred_list", `{"limit":5,"before":null,"chat_jid":"123@g.us"}`) || !parse("starred_list", `{"limit":5,"before":null,"chat_jid":null}`) {
		t.Fatal("starred chat rejected")
	}
	if parse("starred_list", `{"limit":5,"before":null,"chat_jid":"x"}`) {
		t.Fatal("starred invalid chat accepted")
	}
}
