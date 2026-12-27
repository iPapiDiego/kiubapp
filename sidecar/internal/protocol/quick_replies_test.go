package protocol

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"whatsapp-app/sidecar/internal/store"
)

func TestQuickReplyCommands(t *testing.T) {
	id := strings.Repeat("a", 32)
	other := strings.Repeat("b", 32)
	valid := []string{
		`{"v":1,"id":"1","cmd":"quick_replies_list","args":{}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_save","args":{"shortcut":"precio","text":"Hola"}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_save","args":{"id":"` + id + `","shortcut":"café","text":"Línea 1\nLínea 2"}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_delete","args":{"id":"` + id + `"}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_order","args":{"ids":[]}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_order","args":{"ids":["` + id + `","` + other + `"]}}`,
	}
	for _, line := range valid {
		if _, err := Parse([]byte(line)); err != nil {
			t.Fatalf("orden válida rechazada: %s (%v)", line, err)
		}
	}
	invalid := []string{
		`{"v":1,"id":"1","cmd":"quick_replies_list","args":{"x":1}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_save","args":{"shortcut":"precio"}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_save","args":{"shortcut":"precio","text":"Hola","extra":1}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_save","args":{"id":null,"shortcut":"precio","text":"Hola"}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_save","args":{"id":"` + id + `","shortcut":"precio","text":"Hola","x":1}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_save","args":{"shortcut":"","text":"Hola"}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_save","args":{"shortcut":"` + strings.Repeat("a", 33) + `","text":"Hola"}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_save","args":{"shortcut":"con espacio","text":"Hola"}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_save","args":{"shortcut":"/precio","text":"Hola"}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_save","args":{"shortcut":"precio","text":"   "}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_save","args":{"shortcut":"precio","text":"` + strings.Repeat("x", 4001) + `"}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_save","args":{"id":"corto","shortcut":"precio","text":"Hola"}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_delete","args":{}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_delete","args":{"id":"` + id + `","x":1}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_delete","args":{"id":"INVALIDO"}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_order","args":{}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_order","args":{"ids":null}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_order","args":{"ids":["` + id + `","` + id + `"]}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_order","args":{"ids":["` + id + `","x"]}}`,
		`{"v":1,"id":"1","cmd":"quick_reply_order","args":{"ids":["` + id + `"],"x":1}}`,
	}
	for _, line := range invalid {
		if _, err := Parse([]byte(line)); err == nil {
			t.Fatalf("orden inválida aceptada: %s", line)
		}
	}
	many := make([]string, 201)
	for i := range many {
		many[i] = fmt.Sprintf("\"%032x\"", i+1)
	}
	line := `{"v":1,"id":"1","cmd":"quick_reply_order","args":{"ids":[` + strings.Join(many, ",") + `]}}`
	if _, err := Parse([]byte(line)); err == nil {
		t.Fatal("aceptó más de 200 identificadores")
	}
}

func TestQuickReplyListResponseFitsMaxLine(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	worst := strings.Repeat("\x01😀", 2000)
	saved := 0
	for i := 0; i < store.MaxQuickReplies; i++ {
		_, err = s.SaveQuickReply(store.QuickReplyInput{Shortcut: fmt.Sprintf("llena%d", i), Text: worst})
		if err != nil {
			break
		}
		saved++
	}
	if saved == 0 || saved >= store.MaxQuickReplies {
		t.Fatalf("frases guardadas = %d", saved)
	}
	items, err := s.ListQuickReplies()
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	w := NewWriter(&buf)
	if err = w.Success("respuesta-1", map[string]any{"items": items}); err != nil {
		t.Fatal(err)
	}
	if buf.Len() > MaxLine+1 {
		t.Fatalf("la línea mide %d bytes y supera MaxLine (%d)", buf.Len()-1, MaxLine)
	}
	var response struct {
		OK   bool `json:"ok"`
		Data struct {
			Items []store.QuickReply `json:"items"`
		} `json:"data"`
	}
	if json.Unmarshal(buf.Bytes(), &response) != nil || !response.OK || len(response.Data.Items) != saved {
		t.Fatalf("respuesta de lista inválida o incompleta con %d frases", saved)
	}
}
