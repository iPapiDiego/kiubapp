package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func TestEmptyQuotedMessageUsesStoredOriginal(t *testing.T) {
	s, e, _, jid := newPreviewHarness(t)
	if err := s.PutMessage(store.Message{ID: "original", ChatJID: jid.String(), Kind: "image", Media: &store.Media{HasThumb: true}}); err != nil {
		t.Fatal(err)
	}
	info := types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, Sender: jid}, ID: "reply", Timestamp: time.Now()}
	ctx := &waE2E.ContextInfo{StanzaID: proto.String("original"), QuotedMessage: &waE2E.Message{}}
	msg := &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("reply"), ContextInfo: ctx}}
	q := e.mapMessage(info, msg).Quoted
	if q == nil || q.Kind != "image" || q.Preview == "" || q.Available == nil || !*q.Available || q.HasThumb == nil || !*q.HasThumb {
		t.Fatalf("stored quote: %+v", q)
	}
	ctx.StanzaID = proto.String("missing")
	q = e.mapMessage(info, msg).Quoted
	if q == nil || q.Available == nil || *q.Available || q.Preview != "Mensaje no disponible" {
		t.Fatalf("missing quote: %+v", q)
	}
	ctx.QuotedMessage = &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg")}}
	q = e.mapMessage(info, msg).Quoted
	if q == nil || q.Kind != "image" || q.Preview == "" || q.Available == nil || !*q.Available {
		t.Fatalf("embedded media quote: %+v", q)
	}
}
