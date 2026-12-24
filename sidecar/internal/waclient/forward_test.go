package waclient

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

const (
	sourceChat = "111@s.whatsapp.net"
	destChat   = "222@s.whatsapp.net"
)

type forwardFake struct {
	uploads, fetches int
	sent             []*waE2E.Message
	failSend         bool
	denied           bool
}

func (f *forwardFake) net() *forwardNet {
	return &forwardNet{
		mediaNet: mediaNet{
			own: types.NewJID("999", types.DefaultUserServer),
			upload: func(context.Context, []byte, whatsmeow.MediaType) (whatsmeow.UploadResponse, error) {
				f.uploads++
				return whatsmeow.UploadResponse{URL: "https://mmg.example/new", DirectPath: "/new", MediaKey: []byte{9}, FileEncSHA256: []byte{8}, FileSHA256: []byte{7}, FileLength: 4}, nil
			},
			send: func(_ context.Context, _ types.JID, m *waE2E.Message, _ ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
				if f.failSend {
					return whatsmeow.SendResponse{}, errors.New("cut")
				}
				f.sent = append(f.sent, proto.Clone(m).(*waE2E.Message))
				return whatsmeow.SendResponse{}, nil
			},
		},
		canWrite: func(context.Context, types.JID) error {
			if f.denied {
				return errors.New("read only")
			}
			return nil
		},
		fetch: func(context.Context, types.JID, string) error {
			f.fetches++
			return errors.New("not available")
		},
	}
}

func forwardClient(t *testing.T) *Client {
	t.Helper()
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	cache, err := media.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	c.media = cache
	return c
}

func seed(t *testing.T, c *Client, m store.Message, descriptor *waE2E.Message) {
	t.Helper()
	m.ChatJID, m.Reactions = sourceChat, []store.Reaction{}
	if m.Timestamp == 0 {
		m.Timestamp = time.Now().Unix()
	}
	if err := c.chats.PutMessage(m); err != nil {
		t.Fatal(err)
	}
	if descriptor != nil {
		if err := c.chats.SaveMedia(sourceChat, m.ID, descriptor); err != nil {
			t.Fatal(err)
		}
	}
}

func forwardArgs(messageID, to string) protocol.ForwardArgs {
	return protocol.ForwardArgs{ChatJID: sourceChat, MessageID: messageID, ToJID: to, ClientID: retryClientID}
}

func imageSource(direct string) *waE2E.Message {
	return &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg"), DirectPath: proto.String(direct),
		MediaKey: []byte{1}, FileEncSHA256: []byte{2}, FileSHA256: []byte{3}, FileLength: proto.Uint64(4),
		ContextInfo: &waE2E.ContextInfo{StanzaID: proto.String("secret-quote"), MentionedJID: []string{"333@s.whatsapp.net"}}}}
}

func photo(id string, age time.Duration) store.Message {
	return store.Message{ID: id, Kind: "image", Timestamp: time.Now().Add(-age).Unix(), Media: &store.Media{MIME: "image/jpeg", Size: 4}}
}

func TestForwardTextKeepsCardAndCountsForwards(t *testing.T) {
	c := forwardClient(t)
	text := "Mira https://example.com/a ya"
	seed(t, c, store.Message{ID: "t1", Kind: "text", Text: &text, Forwarded: 4,
		Link: &store.LinkPreview{URL: "https://example.com/a", Domain: "example.com", Title: "Título"}}, nil)
	f := &forwardFake{}
	if _, err := c.forward(context.Background(), forwardArgs("t1", destChat), f.net()); err != nil {
		t.Fatal(err)
	}
	body := f.sent[0].GetExtendedTextMessage()
	if body.GetText() != text || body.GetMatchedText() != "https://example.com/a" || body.GetTitle() != "Título" {
		t.Fatalf("card lost: %+v", body)
	}
	if !body.GetContextInfo().GetIsForwarded() || body.GetContextInfo().GetForwardingScore() != 5 || body.GetContextInfo().GetStanzaID() != "" {
		t.Fatalf("forward mark: %+v", body.GetContextInfo())
	}
	row, err := c.chats.GetMessage(destChat, retryMessageID)
	if err != nil || row.Forwarded != 5 || *row.Status != "sent" || row.Link == nil || f.uploads != 0 {
		t.Fatalf("row %+v %v", row, err)
	}
}

func TestForwardReusesFreshKeysWithoutForeignContext(t *testing.T) {
	c := forwardClient(t)
	seed(t, c, photo("p1", time.Hour), imageSource("/v/a?oe=7FFFFFFF"))
	f := &forwardFake{}
	if _, err := c.forward(context.Background(), forwardArgs("p1", destChat), f.net()); err != nil {
		t.Fatal(err)
	}
	sent := f.sent[0].GetImageMessage()
	if f.uploads != 0 || sent.GetDirectPath() != "/v/a?oe=7FFFFFFF" || sent.GetContextInfo().GetStanzaID() != "" ||
		len(sent.GetContextInfo().GetMentionedJID()) != 0 || sent.GetContextInfo().GetForwardingScore() != 1 {
		t.Fatalf("uploads=%d body=%+v", f.uploads, sent)
	}
}

func TestForwardExpiredKeysUploadFromCacheAndRetry(t *testing.T) {
	c := forwardClient(t)
	seed(t, c, photo("p2", 60*24*time.Hour), imageSource("/v/a?oe=10000000"))
	if _, _, err := c.media.Put(sourceChat, "p2", "image/jpeg", strings.NewReader("data")); err != nil {
		t.Fatal(err)
	}
	f := &forwardFake{failSend: true}
	if _, err := c.forward(context.Background(), forwardArgs("p2", destChat), f.net()); err == nil {
		t.Fatal("send should fail")
	}
	row, _ := c.chats.GetMessage(destChat, retryMessageID)
	if *row.Status != "failed" || f.uploads != 1 || f.fetches != 0 {
		t.Fatalf("first attempt %+v uploads=%d", row.Status, f.uploads)
	}
	f.failSend = false
	// El reintento sale de la fila fallida aunque el original ya no exista.
	retry := protocol.ForwardArgs{ChatJID: destChat, MessageID: retryMessageID, ToJID: destChat, ClientID: retryClientID}
	if _, err := c.forward(context.Background(), retry, f.net()); err != nil {
		t.Fatal(err)
	}
	row, _ = c.chats.GetMessage(destChat, retryMessageID)
	if *row.Status != "sent" || len(f.sent) != 1 || f.sent[0].GetImageMessage().GetDirectPath() != "/new" {
		t.Fatalf("retry %+v %+v", row.Status, f.sent)
	}
	if _, err := c.forward(context.Background(), retry, f.net()); err != nil || len(f.sent) != 1 {
		t.Fatalf("sent twice: %d %v", len(f.sent), err)
	}
}

func TestForwardRejects(t *testing.T) {
	text := "hola"
	cases := map[string]store.Message{
		"deleted":   {ID: "x", Kind: "deleted"},
		"view once": {ID: "x", Kind: "image", ViewOnce: true, Media: &store.Media{MIME: "image/jpeg"}},
		"location":  {ID: "x", Kind: "location"},
		"no file":   {ID: "x", Kind: "image", Media: &store.Media{MIME: "image/jpeg"}},
		"expired":   {ID: "x", Kind: "image", Timestamp: 1, Media: &store.Media{MIME: "image/jpeg"}},
	}
	for name, m := range cases {
		c, f := forwardClient(t), &forwardFake{}
		var descriptor *waE2E.Message
		if name == "expired" {
			descriptor = imageSource("/v/a?oe=10000000")
		}
		seed(t, c, m, descriptor)
		if _, err := c.forward(context.Background(), forwardArgs("x", destChat), f.net()); err == nil || len(f.sent) != 0 {
			t.Fatalf("%s forwarded", name)
		}
		if _, err := c.chats.GetMessage(destChat, retryMessageID); err == nil {
			t.Fatalf("%s left a row", name)
		}
	}
	c, f := forwardClient(t), &forwardFake{denied: true}
	seed(t, c, store.Message{ID: "x", Kind: "text", Text: &text}, nil)
	if _, err := c.forward(context.Background(), forwardArgs("x", "120363000000000001@g.us"), f.net()); err == nil || len(f.sent) != 0 {
		t.Fatal("wrote to a read only group")
	}
}

func TestForwardOfflineLeavesRetryableRow(t *testing.T) {
	c := forwardClient(t)
	text := "hola"
	seed(t, c, store.Message{ID: "x", Kind: "text", Text: &text}, nil)
	if _, err := c.forward(context.Background(), forwardArgs("x", destChat), nil); err == nil {
		t.Fatal("offline send reported success")
	}
	row, err := c.chats.FindClient(retryClientID)
	if err != nil || *row.Status != "failed" || len(row.RetryPayload) == 0 {
		t.Fatalf("row %+v %v", row, err)
	}
}

func TestForwardBlockedGroups(t *testing.T) {
	own := types.NewJID("999", types.DefaultUserServer)
	group := func(user string, announce, admin, parent bool) *types.GroupInfo {
		g := &types.GroupInfo{JID: types.NewJID(user, types.GroupServer)}
		g.IsAnnounce, g.IsParent = announce, parent
		g.Participants = []types.GroupParticipant{{JID: own, IsAdmin: admin}}
		return g
	}
	got := blockedGroups(people{own: own}, []*types.GroupInfo{
		group("1", false, false, false), group("2", true, false, false), group("3", true, true, false), group("4", false, true, true),
	})
	if !slices.Equal(got, []string{"2@g.us", "4@g.us"}) {
		t.Fatalf("blocked %v", got)
	}
}

func TestPrivateReplyQuotesOnlyInTheAuthorsChat(t *testing.T) {
	c := forwardClient(t)
	text := "en el grupo"
	group := "120363000000000001@g.us"
	if err := c.chats.PutMessage(store.Message{ID: "g1", ChatJID: group, SenderJID: destChat, SenderName: "Ana", Kind: "text", Text: &text, Reactions: []store.Reaction{}}); err != nil {
		t.Fatal(err)
	}
	reply, to := "g1", "respuesta"
	args := func(chat string) protocol.Conversation {
		id := retryClientID
		return protocol.Conversation{ChatJID: chat, Text: &to, ReplyTo: &reply, ReplyChatJID: &group, ClientID: &id}
	}
	var sent []*waE2E.Message
	send := func(_ context.Context, _ types.JID, m *waE2E.Message, _ ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		sent = append(sent, m)
		return whatsmeow.SendResponse{}, nil
	}
	own := types.NewJID("999", types.DefaultUserServer)
	other := types.NewJID("333", types.DefaultUserServer)
	if _, err := c.sendTextOnce(context.Background(), other, own, args(other.String()), send); err == nil || len(sent) != 0 {
		t.Fatal("quoted someone else in a third chat")
	}
	author := types.NewJID("222", types.DefaultUserServer)
	if _, err := c.sendTextOnce(context.Background(), author, own, args(destChat), send); err != nil {
		t.Fatal(err)
	}
	info := sent[0].GetExtendedTextMessage().GetContextInfo()
	if info.GetRemoteJID() != group || info.GetStanzaID() != "g1" || info.GetParticipant() != destChat {
		t.Fatalf("quote %+v", info)
	}
}
