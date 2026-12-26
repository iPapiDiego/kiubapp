package waclient

import (
	"context"
	"errors"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

func contextMentions(body *waE2E.Message) []string {
	return body.GetExtendedTextMessage().GetContextInfo().GetMentionedJID()
}

func TestSendTextWithMentionsBuildsContextAndStoresThem(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid := types.NewJID("120363000000000001", types.GroupServer)
	clientID := "a4d278af-4338-4c13-9861-8902f7d0f40e"
	text := "hola @34600000001 y @99900000002"
	mentions := []string{"34600000001@s.whatsapp.net", "99900000002@lid"}
	args := protocol.Conversation{
		ChatJID: jid.String(), ClientID: &clientID, Text: &text, Mentions: mentions,
	}
	var got *waE2E.Message
	send := func(_ context.Context, _ types.JID, body *waE2E.Message, _ ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		got = proto.Clone(body).(*waE2E.Message)
		return whatsmeow.SendResponse{}, nil
	}
	if _, err := c.sendTextOnce(context.Background(), jid, jid, args, send); err != nil {
		t.Fatal(err)
	}
	if got.GetExtendedTextMessage().GetText() != text {
		t.Fatalf("texto enviado inesperado: %+v", got)
	}
	sent := contextMentions(got)
	if len(sent) != 2 || sent[0] != mentions[0] || sent[1] != mentions[1] {
		t.Fatalf("menciones enviadas: %v", sent)
	}
	row, err := c.chats.FindClient(clientID)
	if err != nil {
		t.Fatal(err)
	}
	if len(row.Mentions) != 2 || row.Mentions[0] != mentions[0] || row.Mentions[1] != mentions[1] {
		t.Fatalf("menciones guardadas: %v", row.Mentions)
	}
}

func TestSendTextWithoutMentionsKeepsPlainConversation(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid := types.NewJID("120363000000000001", types.GroupServer)
	clientID := "a4d278af-4338-4c13-9861-8902f7d0f40e"
	text := "hola"
	args := protocol.Conversation{ChatJID: jid.String(), ClientID: &clientID, Text: &text}
	var got *waE2E.Message
	send := func(_ context.Context, _ types.JID, body *waE2E.Message, _ ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		got = proto.Clone(body).(*waE2E.Message)
		return whatsmeow.SendResponse{}, nil
	}
	if _, err := c.sendTextOnce(context.Background(), jid, jid, args, send); err != nil {
		t.Fatal(err)
	}
	if got.GetConversation() != text || got.GetExtendedTextMessage() != nil {
		t.Fatalf("sin menciones debe ir como texto simple: %+v", got)
	}
}

func TestSendTextMentionsSurviveFailedRetry(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid := types.NewJID("120363000000000001", types.GroupServer)
	clientID := "a4d278af-4338-4c13-9861-8902f7d0f40e"
	text := "hola @99900000002"
	mentions := []string{"99900000002@lid"}
	args := protocol.Conversation{
		ChatJID: jid.String(), ClientID: &clientID, Text: &text, Mentions: mentions,
	}
	var attempts int
	var retried *waE2E.Message
	send := func(_ context.Context, _ types.JID, body *waE2E.Message, _ ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		attempts++
		if attempts == 1 {
			return whatsmeow.SendResponse{}, errors.New("sin conexión")
		}
		retried = proto.Clone(body).(*waE2E.Message)
		return whatsmeow.SendResponse{}, nil
	}
	if _, err := c.sendTextOnce(context.Background(), jid, jid, args, send); err == nil {
		t.Fatal("se esperaba fallo")
	}
	// La petición reintentada puede venir sin el campo opcional: manda el cuerpo guardado.
	retry := protocol.Conversation{ChatJID: jid.String(), ClientID: &clientID, Text: &text}
	if _, err := c.sendTextOnce(context.Background(), jid, jid, retry, send); err != nil {
		t.Fatal(err)
	}
	if attempts != 2 {
		t.Fatalf("intentos: %d", attempts)
	}
	sent := contextMentions(retried)
	if retried.GetExtendedTextMessage().GetText() != text || len(sent) != 1 || sent[0] != mentions[0] {
		t.Fatalf("reintento perdió menciones: %+v", retried)
	}
}

func TestSendTextWithReplyAndMentionsKeepsBothInContext(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid := types.NewJID("120363000000000001", types.GroupServer)
	quotedID, quotedText := "QUOTEDMENTION", "cita previa"
	if err := c.chats.PutMessage(store.Message{
		ID: quotedID, ChatJID: jid.String(), SenderJID: "34600000003@s.whatsapp.net",
		SenderName: "Ana", FromMe: false, Kind: "text", Text: &quotedText,
		Timestamp: time.Now().Unix(), Reactions: []store.Reaction{},
	}); err != nil {
		t.Fatal(err)
	}
	clientID := "a4d278af-4338-4c13-9861-8902f7d0f40e"
	text := "hola @34600000001"
	mentions := []string{"34600000001@s.whatsapp.net"}
	args := protocol.Conversation{
		ChatJID: jid.String(), ClientID: &clientID, Text: &text,
		ReplyTo: &quotedID, Mentions: mentions,
	}
	var got *waE2E.Message
	send := func(_ context.Context, _ types.JID, body *waE2E.Message, _ ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		got = proto.Clone(body).(*waE2E.Message)
		return whatsmeow.SendResponse{}, nil
	}
	if _, err := c.sendTextOnce(context.Background(), jid, jid, args, send); err != nil {
		t.Fatal(err)
	}
	info := got.GetExtendedTextMessage().GetContextInfo()
	if info.GetStanzaID() != quotedID || len(info.GetMentionedJID()) != 1 || info.GetMentionedJID()[0] != mentions[0] {
		t.Fatalf("contexto de cita y mención inesperado: %+v", info)
	}
}
