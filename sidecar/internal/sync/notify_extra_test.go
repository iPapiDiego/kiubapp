package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

var (
	noticePN    = types.NewJID("111", types.DefaultUserServer)
	noticeLID   = types.NewJID("999", types.HiddenUserServer)
	noticeGroup = types.NewJID("5-1", types.GroupServer)
	peer        = types.NewJID("222", types.DefaultUserServer)
)

func ownEngine(t *testing.T) (*Engine, *[]capturedEvent) {
	_, e, seen := captureEngine(t, nil)
	e.OwnJID = func() types.JID { return noticePN }
	e.ResolveLID = func(j types.JID) types.JID {
		if j == noticePN {
			return noticeLID
		}
		return types.JID{}
	}
	return e, seen
}

func groupText(e *Engine, id string, ctx *waE2E.ContextInfo) {
	e.Handle(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: noticeGroup, Sender: peer, IsGroup: true}, ID: id, Timestamp: time.Now()},
		Message: &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("hola"), ContextInfo: ctx}}})
}

func TestMentionsAndRepliesMatchNumberAndLID(t *testing.T) {
	e, seen := ownEngine(t)
	for i, c := range []struct {
		ctx            *waE2E.ContextInfo
		mention, reply bool
	}{
		{&waE2E.ContextInfo{MentionedJID: []string{noticePN.String()}}, true, false},
		{&waE2E.ContextInfo{MentionedJID: []string{noticeLID.String()}}, true, false},
		{&waE2E.ContextInfo{MentionedJID: []string{peer.String()}}, false, false},
		{&waE2E.ContextInfo{StanzaID: proto.String("x"), Participant: proto.String(noticeLID.String())}, false, true},
		{nil, false, false},
	} {
		groupText(e, string(rune('a'+i)), c.ctx)
		data := lastMessageEvent(*seen).data
		if data["mentions_me"] != c.mention || data["replies_me"] != c.reply {
			t.Fatalf("case %d: %v %v", i, data["mentions_me"], data["replies_me"])
		}
	}
}

func countNamed(events []capturedEvent, name string) (n int) {
	for _, event := range events {
		if event.name == name {
			n++
		}
	}
	return n
}

func TestOnlyReactionsFromOthersToMyMessagesNotify(t *testing.T) {
	e, seen := ownEngine(t)
	send := func(id string, fromMe bool) {
		sender := peer
		if fromMe {
			sender = noticePN
		}
		e.Handle(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: noticeGroup, Sender: sender, IsFromMe: fromMe, IsGroup: true}, ID: id, Timestamp: time.Now()}, Message: &waE2E.Message{Conversation: proto.String("x")}})
	}
	react := func(target, emoji string, fromMe bool) {
		e.Handle(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: noticeGroup, Sender: peer, IsFromMe: fromMe, IsGroup: true}, ID: "r" + target + emoji, Timestamp: time.Now()},
			Message: &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: &waCommon.MessageKey{ID: proto.String(target)}, Text: proto.String(emoji)}}})
	}
	send("mine", true)
	send("theirs", false)
	react("theirs", "👍", false)
	react("mine", "", false)
	react("mine", "👍", true)
	if n := countNamed(*seen, "reaction_notice"); n != 0 {
		t.Fatalf("unexpected notices: %d", n)
	}
	react("mine", "❤", false)
	if n := countNamed(*seen, "reaction_notice"); n != 1 {
		t.Fatalf("expected one notice, got %d", n)
	}
}
