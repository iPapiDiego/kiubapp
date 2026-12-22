package waclient

import (
	"context"
	"errors"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waMmsRetry"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

func successDecode(evt *events.MediaRetry, _ []byte) (*waMmsRetry.MediaRetryNotification, error) {
	if string(evt.Ciphertext) != "good" {
		return nil, errors.New("decrypt failed")
	}
	return &waMmsRetry.MediaRetryNotification{Result: waMmsRetry.MediaRetryNotification_SUCCESS.Enum(), DirectPath: proto.String("/synthetic")}, nil
}

func TestRetryMediaAcceptsLIDEvent(t *testing.T) {
	info, source := retryFixture()
	fake := &fakeRetryClient{}
	fake.send = func() {
		fake.deliver(&events.MediaRetry{MessageID: info.ID, ChatID: types.NewJID("synthetic-lid", types.HiddenUserServer), Ciphertext: []byte("good")})
	}
	if err := retryMediaWith(context.Background(), fake, info, source, func(*waE2E.Message) error { return nil }, successDecode, time.Second); err != nil {
		t.Fatal(err)
	}
}

func TestRetryMediaIgnoresForeignEventThenAcceptsGood(t *testing.T) {
	info, source := retryFixture()
	fake := &fakeRetryClient{}
	fake.send = func() {
		fake.deliver(&events.MediaRetry{MessageID: info.ID, ChatID: info.Chat, Ciphertext: []byte("foreign")})
		fake.deliver(&events.MediaRetry{MessageID: info.ID, ChatID: info.Chat, Ciphertext: []byte("good")})
	}
	if err := retryMediaWith(context.Background(), fake, info, source, func(*waE2E.Message) error { return nil }, successDecode, time.Second); err != nil {
		t.Fatal(err)
	}
}

func TestRetryMessageInfoUsesOriginalAddressing(t *testing.T) {
	pn := types.NewJID("synthetic", types.DefaultUserServer)
	lid := types.NewJID("synthetic-lid", types.HiddenUserServer)
	group := types.NewJID("synthetic-group", types.GroupServer)
	if got := retryMessageInfo(pn, lid, false, "x"); got.Chat != lid || got.IsGroup {
		t.Fatal("incoming direct must use LID")
	}
	if got := retryMessageInfo(pn, lid, true, "x"); got.Chat != pn {
		t.Fatal("own message keeps canonical chat")
	}
	if got := retryMessageInfo(group, lid, false, "x"); got.Chat != group || got.Sender != lid || !got.IsGroup {
		t.Fatal("group participant")
	}
}

func TestRetryMessageInfoUsesOriginalLIDForOwnMessage(t *testing.T) {
	pn := types.NewJID("synthetic", types.DefaultUserServer)
	lid := types.NewJID("synthetic-lid", types.HiddenUserServer)
	if got := retryMessageInfoStored(pn, lid, pn, true, "x", nil); got.Chat != lid {
		t.Fatal("own message must use stored original LID")
	}
	resolved := retryMessageInfoStored(pn, types.JID{}, pn, true, "x", func(j types.JID) types.JID {
		if j == pn {
			return lid
		}
		return types.JID{}
	})
	if resolved.Chat != lid {
		t.Fatal("own message must resolve number to LID")
	}
	fallback := retryMessageInfoStored(pn, types.JID{}, pn, true, "x", func(types.JID) types.JID { return types.JID{} })
	if fallback.Chat != pn {
		t.Fatal("own message without mapping must keep number")
	}
}
func TestChannelMediaGoneOnlyFor404And410(t *testing.T) {
	channel := types.NewJID("synthetic", types.NewsletterServer)
	if !channelMediaGone(channel, whatsmeow.ErrMediaDownloadFailedWith404) || !channelMediaGone(channel, whatsmeow.ErrMediaDownloadFailedWith410) {
		t.Fatal("expected gone")
	}
	if channelMediaGone(channel, whatsmeow.ErrMediaDownloadFailedWith403) || channelMediaGone(types.NewJID("synthetic", types.DefaultUserServer), whatsmeow.ErrMediaDownloadFailedWith404) {
		t.Fatal("unexpected gone")
	}
}

func TestPhoneRequestsAreLimitedToTwo(t *testing.T) {
	phoneSlots <- struct{}{}
	phoneSlots <- struct{}{}
	defer func() { <-phoneSlots; <-phoneSlots }()
	info, source := retryFixture()
	fake := &fakeRetryClient{send: func() { t.Fatal("third request sent") }}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if err := retryMediaWith(ctx, fake, info, source, func(*waE2E.Message) error { return nil }, successDecode, time.Second); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("expected wait")
	}
}
