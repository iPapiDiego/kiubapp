// RUTA FINAL: sidecar/internal/protocol/rich_test.go
// Al colocar: copiar sin el sufijo .txt. Contrato en .pipeline/logs/v160-t3g-pruebas.md
package protocol

import (
	"encoding/json"
	"strings"
	"testing"
)

const (
	richUUID    = "a4d278af-4338-4c13-9861-8902f7d0f40e"
	richSticker = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
	richChat    = "111@s.whatsapp.net"
)

func richParse(t *testing.T, cmd string, args map[string]any) *Error {
	t.Helper()
	line, err := json.Marshal(map[string]any{"v": 1, "id": "r1", "cmd": cmd, "args": args})
	if err != nil {
		t.Fatal(err)
	}
	_, problem := Parse(line)
	return problem
}

func with(base map[string]any, key string, value any) map[string]any {
	out := map[string]any{}
	for k, v := range base {
		out[k] = v
	}
	out[key] = value
	return out
}

func accept(t *testing.T, cmd string, args map[string]any) {
	t.Helper()
	if p := richParse(t, cmd, args); p != nil {
		t.Errorf("%s debía aceptarse: %v -> %s", cmd, args, p.Code)
	}
}

// reject exige invalid_args: "unknown_command" no cuenta como rechazo correcto.
func reject(t *testing.T, cmd string, args map[string]any) {
	t.Helper()
	if p := richParse(t, cmd, args); p == nil || p.Code != "invalid_args" {
		t.Errorf("%s debía dar invalid_args: %v -> %v", cmd, args, p)
	}
}

func options(n int) []string {
	out := []string{}
	for i := 0; i < n; i++ {
		out = append(out, "op"+strings.Repeat("x", i))
	}
	return out
}

func TestParseSendPoll(t *testing.T) {
	base := map[string]any{"chat_jid": richChat, "client_id": richUUID, "question": "¿Cuándo?", "options": []string{"Hoy", "Mañana"}, "multiple": false, "reply_to": nil}
	accept(t, "send_poll", base)
	accept(t, "send_poll", with(base, "options", options(12)))
	for name, bad := range map[string]any{
		"una": []string{"sola"}, "trece": options(13), "vacía": []string{"a", "  "},
		"repetida": []string{"Sí", "Sí"}, "espacios": []string{"a", " a "}, "mayúsculas": []string{"Sí", "sí"},
		"larga": []string{"a", strings.Repeat("á", 101)},
	} {
		t.Log(name)
		reject(t, "send_poll", with(base, "options", bad))
	}
	reject(t, "send_poll", with(base, "question", "   "))
	reject(t, "send_poll", with(base, "question", strings.Repeat("á", 256)))
	reject(t, "send_poll", with(base, "chat_jid", "status@broadcast"))
	reject(t, "send_poll", with(base, "chat_jid", "123@newsletter"))
	reject(t, "send_poll", with(base, "client_id", "no-uuid"))
	reject(t, "send_poll", with(base, "secret", "x"))
}

func TestParseVotePoll(t *testing.T) {
	base := map[string]any{"chat_jid": richChat, "message_id": "ABC", "options": []int{0}}
	accept(t, "vote_poll", base)
	accept(t, "vote_poll", with(base, "options", []int{}))
	reject(t, "vote_poll", with(base, "options", []int{-1}))
	reject(t, "vote_poll", with(base, "options", []int{12}))
	reject(t, "vote_poll", with(base, "options", []int{1, 1}))
	reject(t, "vote_poll", with(base, "options", nil))
}

func TestParseSendLocation(t *testing.T) {
	base := map[string]any{"chat_jid": richChat, "client_id": richUUID, "latitude": 19.4326, "longitude": -99.1332, "name": nil, "reply_to": nil}
	accept(t, "send_location", base)
	accept(t, "send_location", with(with(base, "latitude", -90), "longitude", 180))
	reject(t, "send_location", with(base, "latitude", 90.0001))
	reject(t, "send_location", with(base, "longitude", -180.0001))
	reject(t, "send_location", with(base, "latitude", nil))
	reject(t, "send_location", with(base, "latitude", "19"))
	reject(t, "send_location", with(base, "name", strings.Repeat("a", 101)))
	reject(t, "send_location", with(base, "url", "https://example.com"))
}

func TestParseSendContacts(t *testing.T) {
	base := map[string]any{"chat_jid": richChat, "client_id": richUUID, "jids": []string{"222@s.whatsapp.net"}, "reply_to": nil}
	accept(t, "send_contacts", base)
	eleven := []string{}
	for i := 0; i < 11; i++ {
		eleven = append(eleven, strings.Repeat("2", i+1)+"@s.whatsapp.net")
	}
	accept(t, "send_contacts", with(base, "jids", eleven[:10]))
	for _, bad := range [][]string{{}, eleven, {"222@s.whatsapp.net", "222@s.whatsapp.net"}, {"333@g.us"}, {"222@s.whatsapp.net\nTEL:1"}} {
		reject(t, "send_contacts", with(base, "jids", bad))
	}
	// La interfaz nunca puede dictar el texto de la tarjeta.
	reject(t, "send_contacts", with(base, "vcard", "BEGIN:VCARD"))
	accept(t, "contacts_preview", map[string]any{"jids": []string{"222@s.whatsapp.net"}})
}

func TestParseStickerCommands(t *testing.T) {
	send := map[string]any{"chat_jid": richChat, "client_id": richUUID, "sticker_id": richSticker, "reply_to": nil}
	accept(t, "send_sticker", send)
	for _, bad := range []string{"", "../../etc/passwd", strings.ToUpper(richSticker), richSticker + "a"} {
		reject(t, "send_sticker", with(send, "sticker_id", bad))
	}
	accept(t, "sticker_list", map[string]any{})
	accept(t, "sticker_open", map[string]any{"sticker_id": richSticker})
	accept(t, "sticker_import", map[string]any{"path": "/tmp/a.webp"})
	reject(t, "sticker_import", map[string]any{"path": "a.webp"})
	accept(t, "sticker_set_saved", map[string]any{"sticker_id": richSticker, "saved": true})
	accept(t, "sticker_save_message", map[string]any{"chat_jid": richChat, "message_id": "ABC"})
}

func TestParseRetryAndStatus(t *testing.T) {
	accept(t, "retry_message", map[string]any{"chat_jid": richChat, "client_id": richUUID})
	reject(t, "retry_message", map[string]any{"chat_jid": richChat})
	post := map[string]any{"path": "/tmp/a.jpg", "caption": nil, "client_id": richUUID}
	accept(t, "status_post_photo", post)
	reject(t, "status_post_photo", with(post, "path", "a.jpg"))
	reject(t, "status_post_photo", with(post, "caption", strings.Repeat("a", 701)))
	accept(t, "status_privacy", map[string]any{})
	accept(t, "status_delete", map[string]any{"id": "ABC"})
	reject(t, "status_delete", map[string]any{"id": ""})
}
