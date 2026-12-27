package protocol

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"
)

func TestParse(t *testing.T) {
	tests := []struct{ input, code string }{
		{`{"v":1,"id":"1","cmd":"status","args":{}}`, ""},
		{`{"v":1,"id":"1","cmd":"pair_phone","args":{"phone":"12345678"}}`, ""},
		{`{"v":1,"id":"1","cmd":"pair_phone","args":{"phone":"+12345678"}}`, "invalid_args"},
		{`{"v":1,"id":"1","cmd":"pair_phone","args":{"phone":"1234567"}}`, "invalid_args"},
		{`{"v":1,"id":"1","cmd":"pair_phone","args":{"phone":"1234567890123456"}}`, "invalid_args"},
		{`{"v":1,"id":"1","cmd":"status","args":{"extra":true}}`, "invalid_args"},
		{`{"v":1,"id":"1","cmd":"status","args":null}`, "invalid_request"},
		{`{"v":1,"id":"1","cmd":"hello","args":{}}`, "unknown_command"},
		{`{"v":2,"id":"1","cmd":"status","args":{}}`, "invalid_request"},
		{`{"v":1,"id":"1","cmd":"status","args":{}} {}`, "invalid_request"},
		{`{"v":1,"id":"1","cmd":"status","args":{},"extra":0}`, "invalid_request"},
	}
	for _, tt := range tests {
		_, err := Parse([]byte(tt.input))
		if tt.code == "" && err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if tt.code != "" && (err == nil || err.Code != tt.code) {
			t.Fatalf("wanted %s, got %v", tt.code, err)
		}
	}
}
func TestLineLimits(t *testing.T) {
	for _, size := range []int{MaxLine - 1, MaxLine, MaxLine + 1} {
		count := 0
		err := ReadLines(strings.NewReader(strings.Repeat("a", size)+"\n"), func([]byte) bool { count++; return true })
		if size <= MaxLine && (err != nil || count != 1) {
			t.Fatalf("size %d: %v, %d", size, err, count)
		}
		if size > MaxLine && (err == nil || count != 0) {
			t.Fatalf("accepted oversized line")
		}
	}
}
func TestConcurrentWriter(t *testing.T) {
	var b bytes.Buffer
	w := NewWriter(&b)
	var wg sync.WaitGroup
	for i := 0; i < 100; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			if i%2 == 0 {
				_ = w.Success(fmt.Sprint(i), map[string]any{})
			} else {
				_ = w.Event("state", map[string]any{"state": "starting"})
			}
		}(i)
	}
	wg.Wait()
	lines := bytes.Split(bytes.TrimSpace(b.Bytes()), []byte("\n"))
	if len(lines) != 100 {
		t.Fatalf("got %d lines", len(lines))
	}
	for _, line := range lines {
		var v map[string]any
		if json.Unmarshal(line, &v) != nil || v["v"] != float64(1) {
			t.Fatal("invalid output")
		}
	}
	var failure bytes.Buffer
	_ = NewWriter(&failure).Failure("1", &Error{Code: "invalid_args", Message: "Invalid command arguments"})
	var value map[string]any
	if json.Unmarshal(failure.Bytes(), &value) != nil || value["ok"] != false || value["error"] == nil {
		t.Fatal("invalid error response")
	}
}

func TestChatCommands(t *testing.T) {
	valid := []string{`{"v":1,"id":"1","cmd":"chats_list","args":{"filter":"all","archived":false,"query":"","limit":20,"cursor":null}}`, `{"v":1,"id":"1","cmd":"chat_avatar","args":{"jid":"12345678@s.whatsapp.net"}}`, `{"v":1,"id":"1","cmd":"chats_list","args":{"filter":"all","archived":false,"query":"","limit":500}}`}
	for _, line := range valid {
		if _, err := Parse([]byte(line)); err != nil {
			t.Fatalf("valid command rejected: %v", err)
		}
	}
	invalid := []string{`{"v":1,"id":"1","cmd":"chats_list","args":{"filter":"bad","archived":false,"query":"","limit":20}}`, `{"v":1,"id":"1","cmd":"chats_list","args":{"filter":"all","archived":false,"query":"","limit":501}}`, `{"v":1,"id":"1","cmd":"chat_avatar","args":{"jid":"wrong"}}`}
	for _, line := range invalid {
		if _, err := Parse([]byte(line)); err == nil {
			t.Fatal("invalid command accepted")
		}
	}
}

func TestChatCursorBounds(t *testing.T) {
	command := func(cursor string, query string) []byte {
		b, _ := json.Marshal(map[string]any{"v": 1, "id": "1", "cmd": "chats_list", "args": map[string]any{"filter": "all", "archived": false, "query": query, "limit": 1, "cursor": cursor}})
		return b
	}
	if _, err := Parse(command(strings.Repeat("a", 2048), strings.Repeat("é", 100))); err != nil {
		t.Fatal("valid cursor rejected")
	}
	if _, err := Parse(command(strings.Repeat("a", 2049), strings.Repeat("é", 100))); err == nil {
		t.Fatal("oversize cursor accepted")
	}
	if _, err := Parse(command(strings.Repeat("é", 1025), "")); err == nil {
		t.Fatal("cursor bound must be bytes")
	}
	if _, err := Parse([]byte(`{"v":1,"id":"1","cmd":"chat_avatar","args":{"jid":"123@lid"}}`)); err != nil {
		t.Fatal("lid rejected")
	}
	if _, err := Parse([]byte(`{"v":1,"id":"1","cmd":"chat_avatar","args":{"jid":"abc@lid"}}`)); err == nil {
		t.Fatal("invalid lid accepted")
	}
}

func TestConversationValidation(t *testing.T) {
	good := `{"v":1,"id":"1","cmd":"send_text","args":{"chat_jid":"123@lid","text":"hola","reply_to":null,"client_id":"550e8400-e29b-41d4-a716-446655440000"}}`
	if _, err := Parse([]byte(good)); err != nil {
		t.Fatal("valid send rejected")
	}
	for _, bad := range []string{strings.Replace(good, "550e8400-e29b-41d4-a716-446655440000", "bad", 1), strings.Replace(good, "hola", "", 1), strings.Replace(good, "123@lid", "bad@lid", 1), strings.Replace(good, "hola", strings.Repeat("a", 65537), 1)} {
		if _, err := Parse([]byte(bad)); err == nil {
			t.Fatal("invalid send accepted")
		}
	}
}
