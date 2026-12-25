package protocol

import (
	"encoding/json"
	"testing"
)

func TestMediaDownloadAcceptsSoundOnly(t *testing.T) {
	base := `{"chat_jid":"123@s.whatsapp.net","message_id":"a"`
	a, ok := parseMedia("media_download", json.RawMessage(base+`,"sound":true}`))
	if !ok || a.Sound == nil || !*a.Sound {
		t.Fatal("sound rejected")
	}
	for name, raw := range map[string]string{"null": `,"sound":null}`, "text": `,"sound":"si"}`} {
		if _, ok := parseMedia("media_download", json.RawMessage(base+raw)); ok {
			t.Fatalf("%s accepted", name)
		}
	}
	if _, ok := parseMedia("message_thumb", json.RawMessage(base+`,"sound":true}`)); ok {
		t.Fatal("thumbnail accepted sound")
	}
}
