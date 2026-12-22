package waclient

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

func TestTextRetryKeepsIDAndOriginalBody(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid := types.NewJID("123", types.DefaultUserServer)
	clientID, text := "a4d278af-4338-4c13-9861-8902f7d0f40e", "original"
	args := protocol.Conversation{ChatJID: jid.String(), ClientID: &clientID, Text: &text}
	var sends int
	send := func(_ context.Context, _ types.JID, body *waE2E.Message, extra ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		sends++
		if body.GetConversation() != "original" || extra[0].ID != "A4D278AF43384C1398618902F7D0F40E" {
			t.Fatalf("body or id changed on attempt %d", sends)
		}
		if sends == 1 {
			return whatsmeow.SendResponse{}, errors.New("offline")
		}
		return whatsmeow.SendResponse{}, nil
	}
	call := func() (any, error) { return c.sendTextOnce(context.Background(), jid, jid, args, send) }
	if _, err := call(); err == nil {
		t.Fatal("first attempt should fail")
	}
	text = "changed"
	if _, err := call(); err != nil {
		t.Fatal(err)
	}
	if _, err := call(); err != nil || sends != 2 {
		t.Fatalf("sent message resent: %d %v", sends, err)
	}
	page, err := c.chats.ListMessages(jid.String(), 10, nil)
	if err != nil || len(page.Messages) != 1 || page.Messages[0].ID != "A4D278AF43384C1398618902F7D0F40E" || *page.Messages[0].Status != "sent" {
		t.Fatalf("unexpected page: %+v %v", page, err)
	}
}

func TestFirstSidecarSendAfterClientOfflineFailure(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid := types.NewJID("123", types.DefaultUserServer)
	clientID, text := "a4d278af-4338-4c13-9861-8902f7d0f40e", "waiting in client"
	args := protocol.Conversation{ChatJID: jid.String(), ClientID: &clientID, Text: &text}
	var calls int
	send := func(_ context.Context, _ types.JID, _ *waE2E.Message, extra ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		calls++
		if extra[0].ID != "A4D278AF43384C1398618902F7D0F40E" {
			t.Fatal("wrong id")
		}
		return whatsmeow.SendResponse{}, nil
	}
	if _, err := c.sendTextOnce(context.Background(), jid, jid, args, send); err != nil {
		t.Fatal(err)
	}
	if calls != 1 {
		t.Fatalf("sends: %d", calls)
	}
}

func TestLegacyRetryDoesNotDropUnavailableQuote(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid := types.NewJID("123", types.DefaultUserServer)
	clientID, text, status := "a4d278af-4338-4c13-9861-8902f7d0f40e", "original", "failed"
	if err := c.chats.PutMessage(store.Message{ID: "A4D278AF43384C1398618902F7D0F40E", ChatJID: jid.String(), FromMe: true, Kind: "text", Text: &text, Status: &status, ClientID: clientID, Quoted: &store.Quoted{ID: "missing"}}); err != nil {
		t.Fatal(err)
	}
	args := protocol.Conversation{ChatJID: jid.String(), ClientID: &clientID, Text: &text}
	send := func(context.Context, types.JID, *waE2E.Message, ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		t.Fatal("retry must not discard its quote")
		return whatsmeow.SendResponse{}, nil
	}
	if _, err := c.sendTextOnce(context.Background(), jid, jid, args, send); err == nil {
		t.Fatal("expected unavailable quote error")
	}
	stored, err := c.chats.FindClient(clientID)
	if err != nil || stored.Status == nil || *stored.Status != "failed" {
		t.Fatalf("unexpected status: %+v %v", stored.Status, err)
	}
}

type observedContext struct {
	context.Context
	once    sync.Once
	waiting chan struct{}
}

func (c *observedContext) Done() <-chan struct{} {
	c.once.Do(func() { close(c.waiting) })
	return c.Context.Done()
}

func TestConcurrentFailedMessageRetriesSendOnce(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid := types.NewJID("123", types.DefaultUserServer)
	clientID, text, status := "a4d278af-4338-4c13-9861-8902f7d0f40e", "original", "failed"
	id := "A4D278AF43384C1398618902F7D0F40E"
	if err := c.chats.PutMessage(store.Message{ID: id, ChatJID: jid.String(), FromMe: true, Kind: "text", Text: &text, Status: &status, ClientID: clientID}); err != nil {
		t.Fatal(err)
	}
	args := protocol.Conversation{ChatJID: jid.String(), ClientID: &clientID, Text: &text}
	started, release := make(chan struct{}), make(chan struct{})
	var calls atomic.Int32
	send := func(_ context.Context, _ types.JID, _ *waE2E.Message, _ ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		calls.Add(1)
		close(started)
		<-release
		return whatsmeow.SendResponse{}, nil
	}
	invoke := func(ctx context.Context) error {
		_, err := c.withTextFlight(ctx, clientID, func() (any, error) { return c.sendTextOnce(ctx, jid, jid, args, send) })
		return err
	}
	done := make(chan error, 2)
	go func() { done <- invoke(context.Background()) }()
	<-started
	ctx := &observedContext{Context: context.Background(), waiting: make(chan struct{})}
	go func() { done <- invoke(ctx) }()
	<-ctx.waiting
	close(release)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	page, err := c.chats.ListMessages(jid.String(), 10, nil)
	if err != nil || calls.Load() != 1 || len(page.Messages) != 1 || page.Messages[0].ID != id {
		t.Fatalf("duplicate attempt: %d %+v %v", calls.Load(), page, err)
	}
}

func TestRetryPreservesQuoteAndMentionsAcrossRepeatedFailure(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid := types.NewJID("123", types.DefaultUserServer)
	clientID, original, changed, failed := "a4d278af-4338-4c13-9861-8902f7d0f40e", "hello", "changed", "failed"
	id := "A4D278AF43384C1398618902F7D0F40E"
	want := &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: &original, ContextInfo: &waE2E.ContextInfo{StanzaID: proto.String("quoted"), MentionedJID: []string{"123@s.whatsapp.net"}}}}
	payload, err := proto.Marshal(want)
	if err != nil {
		t.Fatal(err)
	}
	if err := c.chats.PutMessage(store.Message{ID: id, ChatJID: jid.String(), FromMe: true, Kind: "text", Text: &original, Status: &failed, ClientID: clientID, RetryPayload: payload}); err != nil {
		t.Fatal(err)
	}
	args := protocol.Conversation{ChatJID: jid.String(), ClientID: &clientID, Text: &changed}
	var calls int
	send := func(_ context.Context, _ types.JID, body *waE2E.Message, extra ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		calls++
		if !proto.Equal(body, want) || extra[0].ID != id {
			t.Fatal("retry changed the original context")
		}
		if calls == 1 {
			return whatsmeow.SendResponse{}, errors.New("offline")
		}
		return whatsmeow.SendResponse{}, nil
	}
	if _, err := c.sendTextOnce(context.Background(), jid, jid, args, send); err == nil {
		t.Fatal("expected failure")
	}
	if _, err := c.sendTextOnce(context.Background(), jid, jid, args, send); err != nil {
		t.Fatal(err)
	}
	if calls != 2 {
		t.Fatalf("attempts: %d", calls)
	}
}

func TestConcurrentTextAttemptsShareFailure(t *testing.T) {
	c := &Client{}
	started, release := make(chan struct{}), make(chan struct{})
	var calls atomic.Int32
	fn := func() (any, error) {
		calls.Add(1)
		close(started)
		<-release
		return nil, errors.New("send failed")
	}
	done := make(chan error, 2)
	go func() { _, err := c.withTextFlight(context.Background(), "id", fn); done <- err }()
	<-started
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	_, err := c.withTextFlight(ctx, "id", fn)
	if !errors.Is(err, context.DeadlineExceeded) || calls.Load() != 1 {
		t.Fatalf("concurrent attempt did not wait: %d %v", calls.Load(), err)
	}
	close(release)
	if <-done == nil || calls.Load() != 1 {
		t.Fatalf("concurrent sends: %d", calls.Load())
	}
}
