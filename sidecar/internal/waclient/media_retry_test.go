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
	"go.mau.fi/whatsmeow/proto/waMmsRetry"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/media"
)

type fakeRetryClient struct {
	mu      sync.Mutex
	handler whatsmeow.EventHandler
	send    func()
}

func (f *fakeRetryClient) AddEventHandler(h whatsmeow.EventHandler) uint32 {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.handler = h
	return 1
}
func (f *fakeRetryClient) RemoveEventHandler(_ uint32) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.handler = nil
	return true
}
func (f *fakeRetryClient) SendMediaRetryReceipt(_ context.Context, _ *types.MessageInfo, _ []byte) error {
	if f.send != nil {
		f.send()
	}
	return nil
}
func (f *fakeRetryClient) deliver(evt *events.MediaRetry) {
	f.mu.Lock()
	h := f.handler
	f.mu.Unlock()
	if h != nil {
		h(evt)
	}
}
func retryFixture() (*types.MessageInfo, *waE2E.Message) {
	return &types.MessageInfo{MessageSource: types.MessageSource{Chat: types.NewJID("synthetic", types.DefaultUserServer)}, ID: "synthetic"}, &waE2E.Message{ImageMessage: &waE2E.ImageMessage{MediaKey: []byte("synthetic key")}}
}
func TestRetryMediaRestoresPathAndReportsGone(t *testing.T) {
	for _, gone := range []bool{false, true} {
		info, source := retryFixture()
		fake := &fakeRetryClient{}
		fake.send = func() { fake.deliver(&events.MediaRetry{MessageID: info.ID, ChatID: info.Chat}) }
		saved := false
		decode := func(*events.MediaRetry, []byte) (*waMmsRetry.MediaRetryNotification, error) {
			if gone {
				return nil, whatsmeow.ErrMediaNotAvailableOnPhone
			}
			return &waMmsRetry.MediaRetryNotification{Result: waMmsRetry.MediaRetryNotification_SUCCESS.Enum(), DirectPath: proto.String("/synthetic")}, nil
		}
		err := retryMediaWith(context.Background(), fake, info, source, func(*waE2E.Message) error { saved = true; return nil }, decode, time.Second)
		if gone {
			if !errors.Is(err, ErrMediaGone) || saved {
				t.Fatal("expected gone")
			}
			continue
		}
		if err != nil || !saved || source.GetImageMessage().GetDirectPath() != "/synthetic" {
			t.Fatal("path not restored")
		}
	}
}
func TestRetryMediaTimeoutAndCancellation(t *testing.T) {
	info, source := retryFixture()
	fake := &fakeRetryClient{}
	decode := func(*events.MediaRetry, []byte) (*waMmsRetry.MediaRetryNotification, error) {
		t.Fatal("unexpected response")
		return nil, nil
	}
	save := func(*waE2E.Message) error { t.Fatal("unexpected save"); return nil }
	if err := retryMediaWith(context.Background(), fake, info, source, save, decode, time.Millisecond); !errors.Is(err, ErrMediaPhoneUnreachable) {
		t.Fatal("expected timeout")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := retryMediaWith(ctx, fake, info, source, save, decode, time.Second); !errors.Is(err, context.Canceled) {
		t.Fatal("expected cancellation")
	}
}

// Las dos vistas comparten la descarga y, por tanto, la petición al teléfono.
func TestConcurrentViewsShareMediaRetry(t *testing.T) {
	cache, err := media.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	info, source := retryFixture()
	fake := &fakeRetryClient{}
	var sends atomic.Int32
	started := make(chan struct{})
	fake.send = func() { sends.Add(1); close(started) }
	decode := func(*events.MediaRetry, []byte) (*waMmsRetry.MediaRetryNotification, error) {
		return &waMmsRetry.MediaRetryNotification{Result: waMmsRetry.MediaRetryNotification_SUCCESS.Enum(), DirectPath: proto.String("/synthetic")}, nil
	}
	run := func(f *media.LimitedFile) error {
		if err := retryMediaWith(context.Background(), fake, info, source, func(*waE2E.Message) error { return nil }, decode, time.Second); err != nil {
			return err
		}
		_, err := f.Write([]byte("data"))
		return err
	}
	results := make(chan error, 2)
	download := func() {
		_, _, err := cache.Download("synthetic", "synthetic", "image/jpeg", 4, run, nil)
		results <- err
	}
	go download()
	<-started
	go download()
	time.Sleep(30 * time.Millisecond)
	fake.deliver(&events.MediaRetry{MessageID: info.ID, ChatID: info.Chat})
	for range 2 {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
	if sends.Load() != 1 {
		t.Fatalf("unexpected requests: %d", sends.Load())
	}
}

func TestPhoneUnavailableErrorFromRealDecoder(t *testing.T) {
	info, source := retryFixture()
	fake := &fakeRetryClient{}
	fake.send = func() {
		fake.deliver(&events.MediaRetry{MessageID: info.ID, ChatID: info.Chat, Error: &events.MediaRetryError{Code: 2}})
	}
	err := retryMedia(context.Background(), fake, info, source, func(*waE2E.Message) error { t.Fatal("unexpected save"); return nil })
	if !errors.Is(err, ErrMediaGone) {
		t.Fatal("expected phone missing response")
	}
}
