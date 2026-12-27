package protocol

import (
	"encoding/json"
	"strings"
	"testing"
)

const previewToken = "0f8b6a52-2a43-4c7e-9d3b-5b2f7c1e8a90"

func parseLinkLine(t *testing.T, cmd string, args map[string]any) (Command, *Error) {
	t.Helper()
	line, err := json.Marshal(map[string]any{"v": 1, "id": "1", "cmd": cmd, "args": args})
	if err != nil {
		t.Fatal(err)
	}
	return Parse(line)
}

func TestParseLinkPreviewAcceptsOneURL(t *testing.T) {
	for _, url := range []string{"https://example.com", "http://example.com/a?b=1#c"} {
		if _, problem := parseLinkLine(t, "link_preview", map[string]any{"url": url}); problem != nil {
			t.Errorf("%s: %s", url, problem.Code)
		}
	}
}

func TestParseLinkPreviewRejectsBadArguments(t *testing.T) {
	cases := map[string]map[string]any{
		"sin url":         {},
		"campo de más":    {"url": "https://example.com", "title": "inventado"},
		"otro campo":      {"link": "https://example.com"},
		"número":          {"url": 1},
		"nulo":            {"url": nil},
		"vacía":           {"url": ""},
		"demasiado larga": {"url": "https://example.com/" + strings.Repeat("a", 2048)},
	}
	for name, args := range cases {
		if _, problem := parseLinkLine(t, "link_preview", args); problem == nil || problem.Code != "invalid_args" {
			t.Errorf("%s: %+v, want invalid_args", name, problem)
		}
	}
}

func linkSendArgs(chat string, extra map[string]any) map[string]any {
	args := map[string]any{"chat_jid": chat, "text": "https://example.com", "reply_to": nil, "client_id": "a4d278af-4338-4c13-9861-8902f7d0f40e"}
	for key, value := range extra {
		args[key] = value
	}
	return args
}

func TestParseSendTextAcceptsLinkPreviewToken(t *testing.T) {
	const direct, group = "34600000001@s.whatsapp.net", "120363000000000001@g.us"
	cases := map[string]map[string]any{
		"solo":         linkSendArgs(direct, map[string]any{"link_preview_token": previewToken}),
		"con cita":     linkSendArgs(direct, map[string]any{"link_preview_token": previewToken, "reply_to": "ABC"}),
		"menciones":    linkSendArgs(group, map[string]any{"link_preview_token": previewToken, "mentions": []string{direct}}),
		"cita privada": linkSendArgs(direct, map[string]any{"link_preview_token": previewToken, "reply_to": "ABC", "reply_chat_jid": group}),
		"sin token":    linkSendArgs(direct, nil),
	}
	for name, args := range cases {
		command, problem := parseLinkLine(t, "send_text", args)
		if problem != nil {
			t.Errorf("%s: %s", name, problem.Code)
			continue
		}
		// El token debe llegar al cliente dentro de la orden ya validada.
		out, err := json.Marshal(command.Conversation)
		if err != nil {
			t.Fatal(err)
		}
		if _, want := args["link_preview_token"]; want && !strings.Contains(string(out), previewToken) {
			t.Errorf("%s: el token se perdió", name)
		}
	}
}

func TestParseSendTextRejectsBadTokenAndDictatedMetadata(t *testing.T) {
	const direct = "34600000001@s.whatsapp.net"
	bad := []map[string]any{
		{"link_preview_token": "no-es-uuid"},
		{"link_preview_token": strings.ToUpper(previewToken)},
		{"link_preview_token": "urn:uuid:" + previewToken},
		{"link_preview_token": ""},
		{"link_preview_token": nil},
		{"link_preview_token": 7},
		{"link_preview": map[string]any{"title": "inventado"}},
		{"title": "inventado"},
		{"link_preview_token": previewToken, "thumb": "data:image/jpeg;base64,AAAA"},
	}
	for _, extra := range bad {
		if _, problem := parseLinkLine(t, "send_text", linkSendArgs(direct, extra)); problem == nil {
			t.Errorf("aceptado: %v", extra)
		}
	}
}

func TestLinkPreviewTokenOnlyTravelsInSendText(t *testing.T) {
	args := map[string]any{"chat_jid": "34600000001@s.whatsapp.net", "link_preview_token": previewToken}
	for _, cmd := range []string{"mark_read", "messages_older", "subscribe_presence"} {
		if _, problem := parseLinkLine(t, cmd, args); problem == nil {
			t.Errorf("%s aceptó el token", cmd)
		}
	}
}
