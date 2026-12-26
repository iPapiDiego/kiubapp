package protocol

import (
	"encoding/json"
	"strings"
	"testing"
)

func parseMentionArgs(t *testing.T, cmd string, args map[string]any) *Error {
	t.Helper()
	raw, err := json.Marshal(map[string]any{"v": 1, "id": "1", "cmd": cmd, "args": args})
	if err != nil {
		t.Fatal(err)
	}
	_, problem := Parse(raw)
	return problem
}

func sendArgs(chat string, extra map[string]any) map[string]any {
	args := map[string]any{
		"chat_jid":  chat,
		"text":      "hola @34600000001",
		"reply_to":  nil,
		"client_id": testClientID,
	}
	for key, value := range extra {
		args[key] = value
	}
	return args
}

func TestSendTextMentionsAreOptionalInV1(t *testing.T) {
	group := "120363000000000001@g.us"
	for name, extra := range map[string]map[string]any{
		"ausente": {},
		"null":    {"mentions": nil},
		"vacío":   {"mentions": []string{}},
	} {
		if problem := parseMentionArgs(t, "send_text", sendArgs(group, extra)); problem != nil {
			t.Fatalf("%s rechazado: %v", name, problem)
		}
	}
	if problem := parseMentionArgs(t, "send_text", sendArgs("34600000001@s.whatsapp.net", map[string]any{})); problem != nil {
		t.Fatalf("texto directo sin menciones rechazado: %v", problem)
	}
}

func TestSendTextMentionsAcceptValidGroupJIDs(t *testing.T) {
	group := "120363000000000001@g.us"
	valid := [][]string{
		{"34600000001@s.whatsapp.net"},
		{"99900000002@lid"},
		{"34600000001@s.whatsapp.net", "99900000002@lid"},
	}
	for _, mentions := range valid {
		if problem := parseMentionArgs(t, "send_text", sendArgs(group, map[string]any{"mentions": mentions})); problem != nil {
			t.Fatalf("menciones válidas rechazadas %v: %v", mentions, problem)
		}
	}
	if problem := parseMentionArgs(t, "send_text", sendArgs(group, map[string]any{"mentions": nil})); problem != nil {
		t.Fatalf("null en grupo rechazado: %v", problem)
	}
}

func TestSendTextMentionsRejectInvalidJIDsAndNonGroups(t *testing.T) {
	group := "120363000000000001@g.us"
	invalid := []string{
		"34600000001@g.us",
		"34600000001@newsletter",
		"34600000001@broadcast",
		"abc@s.whatsapp.net",
		"1234@s.whatsapp.net",
		"123456789012345678901@s.whatsapp.net",
		"34600000001:1@s.whatsapp.net",
		"34600000001",
		"@s.whatsapp.net",
		"34600000001@s.whatsapp.net.evil",
		"",
	}
	for _, jid := range invalid {
		if problem := parseMentionArgs(t, "send_text", sendArgs(group, map[string]any{"mentions": []string{jid}})); problem == nil {
			t.Fatalf("JID inválido aceptado: %q", jid)
		}
	}
	for _, chat := range []string{
		"34600000001@s.whatsapp.net",
		"99900000002@lid",
		"123@newsletter",
	} {
		if problem := parseMentionArgs(t, "send_text", sendArgs(chat, map[string]any{"mentions": []string{"34600000001@s.whatsapp.net"}})); problem == nil {
			t.Fatalf("menciones aceptadas fuera de grupo: %s", chat)
		}
	}
}

func TestSendTextMentionsLimitAndShape(t *testing.T) {
	group := "120363000000000001@g.us"
	valid := make([]string, MaxMentionIDs)
	for i := range valid {
		valid[i] = "3460000" + strings.Repeat("0", 4) + string(rune('0'+i%10)) + "@s.whatsapp.net"
	}
	if problem := parseMentionArgs(t, "send_text", sendArgs(group, map[string]any{"mentions": valid})); problem != nil {
		t.Fatalf("límite de menciones rechazado: %v", problem)
	}
	over := append(append([]string{}, valid...), "34600000009@s.whatsapp.net")
	if problem := parseMentionArgs(t, "send_text", sendArgs(group, map[string]any{"mentions": over})); problem == nil {
		t.Fatal("demasiadas menciones aceptadas")
	}
	if problem := parseMentionArgs(t, "send_text", sendArgs(group, map[string]any{"mentions": "34600000001@s.whatsapp.net"})); problem == nil {
		t.Fatal("mentions con tipo incorrecto aceptado")
	}
}
