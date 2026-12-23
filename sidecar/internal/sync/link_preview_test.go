package sync

import (
	"bytes"
	"image"
	"image/jpeg"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
)

func jpegBytes(t *testing.T) []byte {
	var b bytes.Buffer
	if err := jpeg.Encode(&b, image.NewRGBA(image.Rect(0, 0, 8, 8)), nil); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func linkMessage(text, matched, title string, thumb []byte) *waE2E.Message {
	return &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{
		Text: proto.String(text), MatchedText: proto.String(matched), Title: proto.String(title),
		Description: proto.String("Una\ndescripción\u202e"), JPEGThumbnail: thumb,
	}}
}

func TestLinkPreviewRejectsHostileContent(t *testing.T) {
	for _, tc := range []struct{ text, matched string }{
		{"mira https://evil.example.com", "https://bank.com"},
		{"mira https://bank.com.evil.example", "https://bank.com"},
		{"javascript:alert(1)", "javascript:alert(1)"},
		{"ftp://files.example.com/a", "ftp://files.example.com/a"},
		{"http://1.2.3.999/a", "http://1.2.3.999/a"},
		{"http://good.com\\@evil.com/", "http://good.com\\@evil.com/"},
	} {
		if got := classifyMessage(linkMessage(tc.text, tc.matched, "Título", nil)).Link; got != nil {
			t.Fatal(tc, got)
		}
	}
	if classifyMessage(linkMessage("https://a.example.com", "https://a.example.com", " \u200b ", nil)).Link != nil {
		t.Fatal("card without title")
	}
}

func TestLinkPreviewShowsTheHostThatOpens(t *testing.T) {
	for _, tc := range []struct{ link, url, domain string }{
		{"http://bank.com@evil.example.com/a", "http://evil.example.com/a", "evil.example.com"},
		{"https://аpple.com/x", "https://xn--pple-43d.com/x", "xn--pple-43d.com"},
		{"https://Example.COM:8443/a?b=1", "https://example.com:8443/a?b=1", "example.com"},
		{"www.example.org", "https://www.example.org", "www.example.org"},
	} {
		got := classifyMessage(linkMessage("ver "+tc.link+".", tc.link, "Título", nil)).Link
		if got == nil || got.URL != tc.url || got.Domain != tc.domain || got.Description != "Una descripción" {
			t.Fatalf("%s: %+v", tc.link, got)
		}
	}
}

func TestLinkPreviewLimitsTitleAndThumbnail(t *testing.T) {
	const link = "https://example.com"
	got := classifyMessage(linkMessage(link, link, strings.Repeat("á", 5000), []byte("no es una imagen"))).Link
	if got == nil || len([]rune(got.Title)) != 200 || got.HasThumb {
		t.Fatalf("%+v", got)
	}
}

func TestEditAndRevokeUpdateTheCardAndItsThumbnail(t *testing.T) {
	e, s, _ := callEngine(t)
	const link = "https://example.com"
	info := types.MessageInfo{MessageSource: types.MessageSource{Chat: callPeer, Sender: callPeer}, ID: "m1", Timestamp: time.Unix(100, 0)}
	chat := callPeer.String()
	original := linkMessage(link, link, "Antes", jpegBytes(t))
	if !e.persistMessage(info, original) {
		t.Fatal("persist")
	}
	if source, err := s.Media(chat, "m1"); err != nil || len(source.GetExtendedTextMessage().GetJPEGThumbnail()) == 0 || source.GetExtendedTextMessage().GetText() != "" {
		t.Fatal(source, err)
	}
	change := func(kind waE2E.ProtocolMessage_Type, edited *waE2E.Message) {
		e.persistMessage(info, &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: kind.Enum(), Key: &waCommon.MessageKey{ID: proto.String("m1")}, EditedMessage: edited}})
	}
	change(waE2E.ProtocolMessage_MESSAGE_EDIT, &waE2E.Message{Conversation: proto.String("sin enlace")})
	if m, err := s.GetMessage(chat, "m1"); err != nil || m.Link != nil {
		t.Fatal(m, err)
	}
	if _, err := s.Media(chat, "m1"); err == nil {
		t.Fatal("thumbnail survived the edit")
	}
	change(waE2E.ProtocolMessage_MESSAGE_EDIT, linkMessage(link, link, "Después", jpegBytes(t)))
	if m, err := s.GetMessage(chat, "m1"); err != nil || m.Link == nil || m.Link.Title != "Después" {
		t.Fatal(m, err)
	}
	change(waE2E.ProtocolMessage_REVOKE, nil)
	e.persistMessage(info, original)
	if m, err := s.GetMessage(chat, "m1"); err != nil || m.Link != nil || m.Kind != "deleted" {
		t.Fatal(m, err)
	}
	if _, err := s.Media(chat, "m1"); err == nil {
		t.Fatal("thumbnail survived the revoke")
	}
}

func TestHistoryAndChannelsKeepTheCard(t *testing.T) {
	e, s, _ := callEngine(t)
	const link = "https://example.com"
	channel := types.NewJID("120000000000000001", types.NewsletterServer)
	n, err := e.ImportNewsletterMessages(channel, []*types.NewsletterMessage{{MessageID: "c1", MessageServerID: 1, Timestamp: time.Unix(50, 0), Message: linkMessage(link, link, "Canal", jpegBytes(t))}})
	if err != nil || n != 1 {
		t.Fatal(n, err)
	}
	m, err := s.GetMessage(channel.String(), "c1")
	if err != nil || m.Link == nil || m.Link.Title != "Canal" {
		t.Fatal(m, err)
	}
	if _, err = s.Media(channel.String(), "c1"); err != nil {
		t.Fatal(err)
	}
	if err = s.Clear(); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Media(channel.String(), "c1"); err == nil {
		t.Fatal("thumbnail survived logout")
	}
}
