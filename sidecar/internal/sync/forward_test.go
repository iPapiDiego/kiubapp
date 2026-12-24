package sync

import (
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func TestForwardMarkAndQuotedGroup(t *testing.T) {
	score := func(forwarded bool, n uint32) uint32 {
		return forwardScore(&waE2E.ContextInfo{IsForwarded: proto.Bool(forwarded), ForwardingScore: proto.Uint32(n)})
	}
	if forwardScore(nil) != 0 || score(false, 9) != 0 || score(true, 0) != 1 || score(true, 7) != 7 {
		t.Fatal("forward score")
	}
	if quotedGroup("1@g.us", "2@s.whatsapp.net") != "1@g.us" || quotedGroup("1@g.us", "1@g.us") != "" || quotedGroup("2@s.whatsapp.net", "3@s.whatsapp.net") != "" {
		t.Fatal("quoted group")
	}
	link := &store.LinkPreview{URL: "https://example.com/a"}
	if ForwardLink("(example.com/a).", link) != "example.com/a" || ForwardLink("sin enlace", link) != "" {
		t.Fatal("forward link")
	}
}
