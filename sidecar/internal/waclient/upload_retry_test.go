package waclient

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

const retryClientID = "a4d278af-4338-4c13-9861-8902f7d0f40e"
const retryMessageID = "A4D278AF43384C1398618902F7D0F40E"

func retryArgs(t *testing.T, voice bool) protocol.MediaArgs {
	t.Helper()
	data, kind, name := []byte("%PDF-1.4 synthetic"), "document", "synthetic.pdf"
	if voice {
		data, kind, name = make([]byte, 64), "audio", "synthetic.ogg"
		copy(data, "OggS")
		copy(data[28:], "OpusHead")
	}
	path, id := filepath.Join(t.TempDir(), name), retryClientID
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	a := protocol.MediaArgs{ClientID: &id, Path: &path, Kind: &kind}
	if voice {
		seconds := uint32(1)
		a.Seconds, a.Waveform = &seconds, make([]byte, 64)
	}
	return a
}

type fakeNet struct {
	uploads, sends atomic.Int32
	failUpload     atomic.Bool
	failSend       atomic.Bool
	gate           chan struct{}
}

func (f *fakeNet) net() *mediaNet {
	return &mediaNet{
		own: types.NewJID("999", types.DefaultUserServer),
		upload: func(context.Context, []byte, whatsmeow.MediaType) (whatsmeow.UploadResponse, error) {
			f.uploads.Add(1)
			if f.gate != nil {
				<-f.gate
			}
			if f.failUpload.Load() {
				return whatsmeow.UploadResponse{}, errors.New("cut")
			}
			return whatsmeow.UploadResponse{}, nil
		},
		send: func(_ context.Context, _ types.JID, _ *waE2E.Message, extra ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
			f.sends.Add(1)
			if extra[0].ID != retryMessageID {
				return whatsmeow.SendResponse{}, errors.New("message id changed")
			}
			if f.failSend.Load() {
				return whatsmeow.SendResponse{}, errors.New("cut")
			}
			return whatsmeow.SendResponse{}, nil
		},
	}
}

func onlyStatus(t *testing.T, c *Client, chat, want string) {
	t.Helper()
	page, err := c.chats.ListMessages(chat, 10, nil)
	if err != nil || len(page.Messages) != 1 || page.Messages[0].ID != retryMessageID || page.Messages[0].Status == nil || *page.Messages[0].Status != want {
		t.Fatalf("want one %s message: %+v %v", want, page, err)
	}
}

func TestMediaRetryResendsFailedWithSameID(t *testing.T) {
	for _, voice := range []bool{false, true} {
		c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
		jid := types.NewJID("123", types.DefaultUserServer)
		a, f := retryArgs(t, voice), &fakeNet{}
		send := func() error { _, err := c.sendMediaOnce(context.Background(), jid, a, f.net()); return err }
		f.failSend.Store(true)
		if send() == nil {
			t.Fatal("first send should fail")
		}
		onlyStatus(t, c, jid.String(), "failed")
		f.failSend.Store(false)
		f.failUpload.Store(true)
		if send() == nil {
			t.Fatal("retry with failed upload reported success")
		}
		onlyStatus(t, c, jid.String(), "failed")
		f.failUpload.Store(false)
		if err := send(); err != nil {
			t.Fatal(err)
		}
		onlyStatus(t, c, jid.String(), "sent")
		if err := send(); err != nil || f.sends.Load() != 2 {
			t.Fatalf("voice=%v: sent message resent: %d %v", voice, f.sends.Load(), err)
		}
	}
}

func TestMediaPendingIsNotResent(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	jid := types.NewJID("123", types.DefaultUserServer)
	pending := "pending"
	if err := c.chats.PutMessage(store.Message{ID: retryMessageID, ChatJID: jid.String(), FromMe: true, Kind: "document", ClientID: retryClientID, Status: &pending}); err != nil {
		t.Fatal(err)
	}
	f := &fakeNet{}
	if _, err := c.sendMediaOnce(context.Background(), jid, retryArgs(t, false), f.net()); err != nil || f.uploads.Load() != 0 {
		t.Fatalf("pending resent: %d %v", f.uploads.Load(), err)
	}
}

func TestMediaConcurrentAttemptsUploadOnce(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	jid := types.NewJID("123", types.DefaultUserServer)
	a, f := retryArgs(t, false), &fakeNet{gate: make(chan struct{})}
	var wg sync.WaitGroup
	for range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := c.sendMediaOnce(context.Background(), jid, a, f.net()); err != nil {
				t.Error(err)
			}
		}()
	}
	time.Sleep(100 * time.Millisecond)
	close(f.gate)
	wg.Wait()
	if f.uploads.Load() != 1 || f.sends.Load() != 1 {
		t.Fatalf("uploads=%d sends=%d", f.uploads.Load(), f.sends.Load())
	}
}

func TestDiscardFailedRemovesOnlyOwnFailedRow(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	jid := types.NewJID("123", types.DefaultUserServer)
	a, f := retryArgs(t, false), &fakeNet{}
	f.failSend.Store(true)
	_, _ = c.sendMediaOnce(context.Background(), jid, a, f.net())
	discard := func(chat string) bool {
		id := retryClientID
		out, err := c.conversation(context.Background(), "discard_failed", protocol.Conversation{ChatJID: chat, ClientID: &id})
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]any)["removed"].(bool)
	}
	if discard("456@s.whatsapp.net") {
		t.Fatal("removed from another chat")
	}
	if !discard(jid.String()) {
		t.Fatal("failed row kept")
	}
	page, err := c.chats.ListMessages(jid.String(), 10, nil)
	if err != nil || len(page.Messages) != 0 {
		t.Fatalf("row still listed: %+v %v", page, err)
	}
	if chat, err := c.chats.Get(jid.String()); err != nil || chat.Last != nil {
		t.Fatalf("preview kept discarded message: %+v %v", chat.Last, err)
	}
	f.failSend.Store(false)
	if _, err := c.sendMediaOnce(context.Background(), jid, a, f.net()); err != nil {
		t.Fatal(err)
	}
	if discard(jid.String()) {
		t.Fatal("removed a sent message")
	}
}
