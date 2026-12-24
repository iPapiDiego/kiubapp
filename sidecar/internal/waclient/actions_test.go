package waclient

import (
	"context"
	"errors"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

const groupChat = "120363000000000001@g.us"

type actionFake struct {
	sent            []*waE2E.Message
	admin, pin, cut bool
}

func (f *actionFake) net() *actionNet {
	return &actionNet{
		send: func(_ context.Context, _ types.JID, m *waE2E.Message) error {
			if f.cut {
				return errors.New("cut")
			}
			f.sent = append(f.sent, m)
			return nil
		},
		key: func(chat, sender types.JID, id types.MessageID) *waCommon.MessageKey {
			return &waCommon.MessageKey{RemoteJID: proto.String(chat.String()), ID: proto.String(id), FromMe: proto.Bool(sender.IsEmpty())}
		},
		admin:  func(context.Context, types.JID) bool { return f.admin },
		canPin: func(context.Context, types.JID) bool { return f.pin },
	}
}

func put(t *testing.T, c *Client, chat, id string, mine bool, age time.Duration) {
	t.Helper()
	text, status := "hola", "sent"
	m := store.Message{ID: id, ChatJID: chat, FromMe: mine, SenderJID: "333@s.whatsapp.net", Kind: "text", Text: &text, Timestamp: time.Now().Add(-age).Unix(), Reactions: []store.Reaction{}}
	if mine {
		m.Status = &status
	}
	if err := c.chats.PutMessage(m); err != nil {
		t.Fatal(err)
	}
}

func run(c *Client, cmd string, a protocol.ActionArgs, f *actionFake) (any, error) {
	return c.action(context.Background(), cmd, a, f.net())
}

func act(chat, id string) protocol.ActionArgs {
	return protocol.ActionArgs{ChatJID: chat, MessageID: id}
}

func TestEditOnlyOwnTextInsideFifteenMinutes(t *testing.T) {
	c, f := forwardClient(t), &actionFake{}
	put(t, c, sourceChat, "new", true, time.Minute)
	put(t, c, sourceChat, "old", true, 15*time.Minute+time.Second)
	put(t, c, sourceChat, "theirs", false, time.Minute)
	for _, id := range []string{"old", "theirs", "missing"} {
		a := act(sourceChat, id)
		a.Text = "otro"
		if _, err := run(c, "edit_message", a, f); err == nil {
			t.Fatal(id)
		}
	}
	a := act(sourceChat, "new")
	a.Text = "corregido"
	if _, err := run(c, "edit_message", a, f); err != nil {
		t.Fatal(err)
	}
	edit := f.sent[0].GetEditedMessage().GetMessage().GetProtocolMessage()
	row, _ := c.chats.GetMessage(sourceChat, "new")
	if len(f.sent) != 1 || edit.GetEditedMessage().GetConversation() != "corregido" || !row.Edited || *row.Text != "corregido" {
		t.Fatalf("%d %+v", len(f.sent), row)
	}
}

func TestEditCaptionKeepsTheUploadedPhoto(t *testing.T) {
	c, f := forwardClient(t), &actionFake{}
	caption := "antes"
	m := photo("p", time.Minute)
	m.FromMe, m.Caption = true, &caption
	seed(t, c, m, imageSource("/v/a"))
	a := act(sourceChat, "p")
	a.Text = "después"
	if _, err := run(c, "edit_message", a, f); err != nil {
		t.Fatal(err)
	}
	body := f.sent[0].GetEditedMessage().GetMessage().GetProtocolMessage().GetEditedMessage().GetImageMessage()
	saved, _ := c.chats.Media(sourceChat, "p")
	if body.GetCaption() != "después" || body.GetDirectPath() != "/v/a" || saved.GetImageMessage().GetCaption() != "después" {
		t.Fatalf("%+v", body)
	}
}

func TestRevokeNeedsOwnershipOrAdminAndTime(t *testing.T) {
	c, f := forwardClient(t), &actionFake{}
	put(t, c, groupChat, "mine", true, time.Hour)
	put(t, c, groupChat, "theirs", false, time.Hour)
	put(t, c, groupChat, "old", true, revokeWindow+time.Hour)
	put(t, c, sourceChat, "direct", false, time.Hour)
	everyone := func(chat, id string) protocol.ActionArgs {
		a := act(chat, id)
		a.Scope = "everyone"
		return a
	}
	for _, id := range []string{"theirs", "old"} {
		if _, err := run(c, "delete_message", everyone(groupChat, id), f); err == nil {
			t.Fatal(id)
		}
	}
	f.admin = true
	if _, err := run(c, "delete_message", everyone(sourceChat, "direct"), f); err == nil {
		t.Fatal("admin means nothing outside groups")
	}
	for _, id := range []string{"mine", "theirs"} {
		if _, err := run(c, "delete_message", everyone(groupChat, id), f); err != nil {
			t.Fatal(id, err)
		}
		if row, _ := c.chats.GetMessage(groupChat, id); row.Kind != "deleted" || row.Text != nil {
			t.Fatalf("%+v", row)
		}
	}
	if len(f.sent) != 2 || f.sent[1].GetProtocolMessage().GetKey().GetFromMe() {
		t.Fatal("revoke key")
	}
}

func TestDeleteForMeStaysOnThisDevice(t *testing.T) {
	c, f := forwardClient(t), &actionFake{}
	put(t, c, groupChat, "m", false, 100*time.Hour)
	a := act(groupChat, "m")
	a.Scope = "me"
	// Sin conexión también vale: no hay nada que enviar.
	if _, err := c.action(context.Background(), "delete_message", a, nil); err != nil {
		t.Fatal(err)
	}
	put(t, c, groupChat, "m", false, time.Minute)
	if _, err := c.chats.GetMessage(groupChat, "m"); err == nil {
		t.Fatal("came back")
	}
	put(t, c, groupChat, "n", false, time.Minute)
	a = act(groupChat, "n")
	a.Scope = "me"
	if _, err := run(c, "delete_message", a, f); err != nil || len(f.sent) != 0 {
		t.Fatal("delete for me must not send", err)
	}
}

func TestPinRespectsGroupPermissionAndDuration(t *testing.T) {
	c, f := forwardClient(t), &actionFake{}
	put(t, c, groupChat, "m", false, time.Hour)
	week := 604800
	a := act(groupChat, "m")
	a.DurationS = &week
	if _, err := run(c, "pin_message", a, f); err == nil {
		t.Fatal("no permission")
	}
	f.pin = true
	if _, err := run(c, "pin_message", a, f); err != nil {
		t.Fatal(err)
	}
	pinned, _ := c.chats.Pinned(groupChat, time.Now())
	if pinned == nil || pinned.ID != "m" || f.sent[0].GetMessageContextInfo().GetMessageAddOnDurationInSecs() != 604800 {
		t.Fatalf("%+v", pinned)
	}
	zero := 0
	a.DurationS = &zero
	if _, err := run(c, "pin_message", a, f); err != nil {
		t.Fatal(err)
	}
	if pinned, _ = c.chats.Pinned(groupChat, time.Now()); pinned != nil || f.sent[1].GetPinInChatMessage().GetType() != waE2E.PinInChatMessage_UNPIN_FOR_ALL {
		t.Fatal("still pinned")
	}
}

func TestMessageInfoHidesReadTimeOnlyInDirectChats(t *testing.T) {
	c := forwardClient(t)
	for _, chat := range []string{sourceChat, groupChat} {
		put(t, c, chat, "m-"+chat[:3], true, 0)
		id := "m-" + chat[:3]
		for _, r := range []struct {
			kind string
			at   int64
		}{{"delivered", 10}, {"read", 20}, {"read", 30}, {"played", 25}} {
			if err := c.chats.PutReceipt(chat, id, "333@s.whatsapp.net", r.kind, r.at); err != nil {
				t.Fatal(err)
			}
		}
		off := false
		a := act(chat, id)
		a.ReadReceipts = &off
		got, err := run(c, "message_info", a, &actionFake{})
		if err != nil {
			t.Fatal(err)
		}
		entry := got.(map[string]any)["entries"].([]infoEntry)[0]
		read := int64(0)
		if chat == groupChat {
			read = 20
		}
		if entry.DeliveredAt != 10 || entry.PlayedAt != 25 || entry.ReadAt != read {
			t.Fatalf("%s %+v", chat, entry)
		}
	}
}

func TestFrequentlyForwardedGoesToOneChatPerSend(t *testing.T) {
	c := forwardClient(t)
	text := "cadena"
	seed(t, c, store.Message{ID: "often", Kind: "text", Text: &text, Forwarded: 5}, nil)
	f := &forwardFake{}
	send := func(batch, to, client string) error {
		a := protocol.ForwardArgs{ChatJID: sourceChat, MessageID: "often", ToJID: to, ClientID: client, BatchID: batch}
		_, err := c.forward(context.Background(), a, f.net())
		return err
	}
	if send("", destChat, "00000000-0000-4000-8000-000000000001") == nil {
		t.Fatal("a send without batch must not skip the limit")
	}
	if err := send("b1", destChat, "00000000-0000-4000-8000-000000000002"); err != nil {
		t.Fatal(err)
	}
	if send("b1", "444@s.whatsapp.net", "00000000-0000-4000-8000-000000000003") == nil || len(f.sent) != 1 {
		t.Fatal("second destination in the same send")
	}
}

func TestEditKeepsOnlyTheMentionsStillWritten(t *testing.T) {
	c, f := forwardClient(t), &actionFake{}
	text, status := "hola @34600000001 y @99900000002", "sent"
	mentions := []string{"34600000001@s.whatsapp.net", "99900000002@lid"}
	for _, id := range []string{"kept", "gone"} {
		if err := c.chats.PutMessage(store.Message{ID: id, ChatJID: groupChat, FromMe: true, Kind: "text", Text: &text,
			Status: &status, Mentions: mentions, Timestamp: time.Now().Unix(), Reactions: []store.Reaction{}}); err != nil {
			t.Fatal(err)
		}
	}
	edit := func(id, next string) *waE2E.Message {
		a := act(groupChat, id)
		a.Text = next
		if _, err := run(c, "edit_message", a, f); err != nil {
			t.Fatal(err)
		}
		return f.sent[len(f.sent)-1].GetEditedMessage().GetMessage().GetProtocolMessage().GetEditedMessage()
	}
	body := edit("kept", "adiós @99900000002 y @34600000009")
	got := body.GetExtendedTextMessage().GetContextInfo().GetMentionedJID()
	row, _ := c.chats.GetMessage(groupChat, "kept")
	if len(got) != 1 || got[0] != "99900000002@lid" || len(row.Mentions) != 1 {
		t.Fatal(got, row.Mentions)
	}
	if edit("gone", "sin nadie").GetConversation() != "sin nadie" {
		t.Fatal("plain text expected")
	}
}

func TestEditCaptionRewritesItsMentions(t *testing.T) {
	c, f := forwardClient(t), &actionFake{}
	caption := "con @34600000001"
	source := imageSource("/v/a")
	source.ImageMessage.ContextInfo = &waE2E.ContextInfo{MentionedJID: []string{"34600000001@s.whatsapp.net"}}
	m := photo("p", time.Minute)
	m.FromMe, m.Caption = true, &caption
	seed(t, c, m, source)
	for _, step := range []struct {
		text string
		want int
	}{{"otra vez @34600000001", 1}, {"ya no", 0}} {
		a := act(sourceChat, "p")
		a.Text = step.text
		if _, err := run(c, "edit_message", a, f); err != nil {
			t.Fatal(err)
		}
		body := f.sent[len(f.sent)-1].GetEditedMessage().GetMessage().GetProtocolMessage().GetEditedMessage()
		if len(body.GetImageMessage().GetContextInfo().GetMentionedJID()) != step.want {
			t.Fatal(step.text)
		}
	}
}
