package waclient

import (
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
	"testing"
)

func TestMediaCaptionMentionsPreserveQuotedContext(t *testing.T) {
	for _, kind := range []string{"image", "video", "document"} {
		body := buildMediaMessage(kind, "x", "name", nil, whatsmeow.UploadResponse{})
		quote := &waE2E.ContextInfo{StanzaID: proto.String("quote")}
		attachQuotedContext(body, quote)
		applyMediaMentions(body, []string{"12345@s.whatsapp.net"})
		var got *waE2E.ContextInfo
		switch kind {
		case "image":
			got = body.GetImageMessage().GetContextInfo()
		case "video":
			got = body.GetVideoMessage().GetContextInfo()
		case "document":
			got = body.GetDocumentMessage().GetContextInfo()
		}
		if got.GetStanzaID() != "quote" || len(got.GetMentionedJID()) != 1 || got.GetMentionedJID()[0] != "12345@s.whatsapp.net" {
			t.Fatal("quote or mentions missing")
		}
	}
}
