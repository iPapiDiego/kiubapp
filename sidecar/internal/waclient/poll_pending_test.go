package waclient

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

func storeTestPoll(t *testing.T, c *Client, chat, author string, multiple bool) {
	t.Helper()
	msg := store.Message{ID: "P1", ChatJID: chat, SenderJID: author, SenderName: "Ana", Kind: "poll", Timestamp: 10,
		Poll: &store.Poll{Question: "¿Qué?", Options: []store.PollOption{{Name: "A"}, {Name: "B"}}, Multiple: multiple}}
	if err := c.chats.PutMessage(msg); err != nil {
		t.Fatal(err)
	}
}

func TestVotePollWithFakeNetwork(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	chat := types.NewJID("123", types.GroupServer)
	author := types.NewJID("111", types.DefaultUserServer)
	storeTestPoll(t, c, chat.String(), author.String(), true)
	var gotInfo types.MessageInfo
	var gotVote *waE2E.PollVoteMessage
	var sent *waE2E.Message
	ts := int64(100)
	net := &pollNet{
		encrypt: func(_ context.Context, info *types.MessageInfo, vote *waE2E.PollVoteMessage) (*waE2E.PollUpdateMessage, error) {
			gotInfo, gotVote = *info, proto.Clone(vote).(*waE2E.PollVoteMessage)
			return &waE2E.PollUpdateMessage{SenderTimestampMS: proto.Int64(ts), PollCreationMessageKey: &waCommon.MessageKey{ID: proto.String("P1")}}, nil
		},
		send: func(_ context.Context, _ types.JID, msg *waE2E.Message, _ ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
			sent = proto.Clone(msg).(*waE2E.Message)
			return whatsmeow.SendResponse{}, nil
		},
	}
	args := protocol.SendArgs{MessageID: proto.String("P1"), VoteOptions: []int{1}}
	if _, err := c.votePollWith(context.Background(), chat, args, net); err != nil {
		t.Fatal(err)
	}
	if gotInfo.Sender.ToNonAD() != author || gotInfo.Chat.ToNonAD() != chat || !gotInfo.IsGroup || gotInfo.IsFromMe || gotInfo.ID != "P1" {
		t.Fatalf("info del voto: %+v", gotInfo)
	}
	wantB := sha256.Sum256([]byte("B"))
	if len(gotVote.GetSelectedOptions()) != 1 || !bytes.Equal(gotVote.GetSelectedOptions()[0], wantB[:]) {
		t.Fatalf("hashes enviados: %x", gotVote.GetSelectedOptions())
	}
	if sent.GetPollUpdateMessage() == nil {
		t.Fatalf("no salió PollUpdateMessage: %+v", sent)
	}
	m, _ := c.chats.GetMessage(chat.String(), "P1")
	if m.Poll.Options[1].Votes != 1 || !m.Poll.Options[1].Mine || m.Poll.Options[0].Votes != 0 || m.Poll.Voters != 1 {
		t.Fatalf("recuento tras votar: %+v", m.Poll)
	}
	// Retirar el voto (vacío) lo deja a cero.
	ts = 200
	args = protocol.SendArgs{MessageID: proto.String("P1"), VoteOptions: []int{}}
	if _, err := c.votePollWith(context.Background(), chat, args, net); err != nil {
		t.Fatal(err)
	}
	if len(gotVote.GetSelectedOptions()) != 0 {
		t.Fatalf("retirada con hashes: %x", gotVote.GetSelectedOptions())
	}
	m, _ = c.chats.GetMessage(chat.String(), "P1")
	if m.Poll.Options[1].Votes != 0 || m.Poll.Options[1].Mine || m.Poll.Voters != 0 {
		t.Fatalf("recuento tras retirar: %+v", m.Poll)
	}
}

func TestVotePollRejectsInvalidAndKeepsCountOnSendFailure(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	chat := types.NewJID("222", types.DefaultUserServer)
	storeTestPoll(t, c, chat.String(), chat.String(), false)
	encryptCalls := 0
	failSend := errors.New("sin red")
	net := &pollNet{
		encrypt: func(context.Context, *types.MessageInfo, *waE2E.PollVoteMessage) (*waE2E.PollUpdateMessage, error) {
			encryptCalls++
			return &waE2E.PollUpdateMessage{SenderTimestampMS: proto.Int64(10)}, nil
		},
		send: func(context.Context, types.JID, *waE2E.Message, ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
			return whatsmeow.SendResponse{}, failSend
		},
	}
	// Dos respuestas en una encuesta de una sola: rechazo antes de cifrar.
	if _, err := c.votePollWith(context.Background(), chat, protocol.SendArgs{MessageID: proto.String("P1"), VoteOptions: []int{0, 1}}, net); !errors.Is(err, ErrInvalidArgs) {
		t.Fatalf("elección múltiple en encuesta única: %v", err)
	}
	// Índice fuera de las opciones reales: rechazo.
	if _, err := c.votePollWith(context.Background(), chat, protocol.SendArgs{MessageID: proto.String("P1"), VoteOptions: []int{2}}, net); !errors.Is(err, ErrInvalidArgs) {
		t.Fatalf("índice fuera de rango: %v", err)
	}
	if encryptCalls != 0 {
		t.Fatalf("cifró %d votos inválidos", encryptCalls)
	}
	if _, err := c.votePollWith(context.Background(), chat, protocol.SendArgs{MessageID: proto.String("P1"), VoteOptions: []int{0}}, net); !errors.Is(err, failSend) {
		t.Fatalf("fallo de red: %v", err)
	}
	m, _ := c.chats.GetMessage(chat.String(), "P1")
	if m.Poll.Options[0].Votes != 0 || m.Poll.Voters != 0 {
		t.Fatalf("un envío fallido no debe contar: %+v", m.Poll)
	}
	// Sin encuesta no se vota.
	if _, err := c.votePollWith(context.Background(), chat, protocol.SendArgs{MessageID: proto.String("NOEXISTE"), VoteOptions: []int{0}}, net); err == nil {
		t.Fatal("votó en una encuesta inexistente")
	}
	// Contexto cancelado: ni cifra ni envía.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := c.votePollWith(ctx, chat, protocol.SendArgs{MessageID: proto.String("P1"), VoteOptions: []int{0}}, net); !errors.Is(err, context.Canceled) {
		t.Fatalf("contexto cancelado: %v", err)
	}
	_ = time.Now()
}
