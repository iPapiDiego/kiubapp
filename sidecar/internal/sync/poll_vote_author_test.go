package sync

import (
	"crypto/sha256"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
)

func testPollCreationMsg(question string, options ...string) *waE2E.Message {
	items := make([]*waE2E.PollCreationMessage_Option, 0, len(options))
	for _, name := range options {
		items = append(items, &waE2E.PollCreationMessage_Option{OptionName: proto.String(name)})
	}
	return &waE2E.Message{PollCreationMessageV3: &waE2E.PollCreationMessage{
		Name: proto.String(question), Options: items, SelectableOptionsCount: proto.Uint32(1),
	}}
}

func testPollVoteUpdate(pollID string, fromMe bool, chat, participant string) *waE2E.Message {
	key := &waCommon.MessageKey{ID: proto.String(pollID), FromMe: proto.Bool(fromMe)}
	if chat != "" {
		key.RemoteJID = proto.String(chat)
	}
	if participant != "" {
		key.Participant = proto.String(participant)
	}
	return &waE2E.Message{PollUpdateMessage: &waE2E.PollUpdateMessage{
		PollCreationMessageKey: key, SenderTimestampMS: proto.Int64(500),
	}}
}

func testPollVoteCount(t *testing.T, e *Engine, chat, pollID string) (a, b, voters int) {
	t.Helper()
	m, err := e.Store.GetMessage(chat, pollID)
	if err != nil || m.Poll == nil || len(m.Poll.Options) != 2 {
		t.Fatalf("encuesta %s: %+v %v", pollID, m.Poll, err)
	}
	return m.Poll.Options[0].Votes, m.Poll.Options[1].Votes, m.Poll.Voters
}

func addHashVote(e *Engine, name string) {
	sum := sha256.Sum256([]byte(name))
	e.DecryptVote = func(types.MessageInfo, *waE2E.Message) (*waE2E.PollVoteMessage, error) {
		return &waE2E.PollVoteMessage{SelectedOptions: [][]byte{sum[:]}}, nil
	}
}

func TestPollAuthorVoteOnReceivedPollIsCounted(t *testing.T) {
	for _, tc := range []struct {
		name       string
		chat, from types.JID
		group      bool
	}{
		{"grupo", types.NewJID("123", types.GroupServer), types.NewJID("111", types.DefaultUserServer), true},
		{"directo", types.NewJID("111", types.DefaultUserServer), types.NewJID("111", types.DefaultUserServer), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e := richEngine(t)
			addHashVote(e, "B")
			info := types.MessageInfo{MessageSource: types.MessageSource{Chat: tc.chat, Sender: tc.from, IsGroup: tc.group}, ID: "P1", Timestamp: time.Now()}
			if !e.persistMessage(info, testPollCreationMsg("¿Qué?", "A", "B")) {
				t.Fatal("no se guardó la encuesta")
			}
			// El autor recibido vota en su propia encuesta: su clave trae FromMe=true.
			voteInfo := types.MessageInfo{MessageSource: types.MessageSource{Chat: tc.chat, Sender: tc.from, IsGroup: tc.group}, ID: "V1", Timestamp: time.Now()}
			if !e.persistMessage(voteInfo, testPollVoteUpdate("P1", true, tc.chat.String(), tc.from.String())) {
				t.Fatal("el voto no puede detener la sincronización")
			}
			a, b, voters := testPollVoteCount(t, e, tc.chat.String(), "P1")
			if voters != 1 || a != 0 || b != 1 {
				t.Fatalf("voto del autor descartado: A=%d B=%d votantes=%d", a, b, voters)
			}
		})
	}
}

func TestPollAuthorVoteMatchesLIDAndNumber(t *testing.T) {
	lid := types.NewJID("999", types.HiddenUserServer)
	pn := types.NewJID("5215512345678", types.DefaultUserServer)
	chat := types.NewJID("123", types.GroupServer)
	for _, tc := range []struct {
		name          string
		pollJID, vote types.JID
	}{
		{"autor LID vota con número", lid, pn},
		{"autor número vota con LID", pn, lid},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e := richEngine(t)
			addHashVote(e, "A")
			e.ResolvePN = func(j types.JID) types.JID {
				if j.ToNonAD() == lid {
					return pn
				}
				return types.JID{}
			}
			e.ResolveLID = func(j types.JID) types.JID {
				if j.ToNonAD() == pn {
					return lid
				}
				return types.JID{}
			}
			pollInfo := types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: tc.pollJID, IsGroup: true}, ID: "P1", Timestamp: time.Now()}
			if !e.persistMessage(pollInfo, testPollCreationMsg("¿Qué?", "A", "B")) {
				t.Fatal("no se guardó la encuesta")
			}
			voteInfo := types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: tc.vote, IsGroup: true}, ID: "V1", Timestamp: time.Now()}
			if !e.persistMessage(voteInfo, testPollVoteUpdate("P1", true, chat.String(), tc.pollJID.String())) {
				t.Fatal("el voto no puede detener la sincronización")
			}
			a, b, voters := testPollVoteCount(t, e, chat.String(), "P1")
			if voters != 1 || a != 1 || b != 0 {
				t.Fatalf("voto con LID/número descartado: A=%d B=%d votantes=%d", a, b, voters)
			}
		})
	}
}

func TestPollFromMeFromThirdPartyIsRejected(t *testing.T) {
	chat := types.NewJID("123", types.GroupServer)
	author := types.NewJID("111", types.DefaultUserServer)
	other := types.NewJID("888", types.DefaultUserServer)
	for _, tc := range []struct {
		name     string
		ownPoll  bool
		pollFrom types.JID
	}{
		{"encuesta recibida", false, author},
		{"encuesta propia", true, types.NewJID("999", types.DefaultUserServer)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e := richEngine(t)
			addHashVote(e, "A")
			pollInfo := types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: tc.pollFrom, IsGroup: true, IsFromMe: tc.ownPoll}, ID: "P1", Timestamp: time.Now()}
			if !e.persistMessage(pollInfo, testPollCreationMsg("¿Qué?", "A", "B")) {
				t.Fatal("no se guardó la encuesta")
			}
			voteInfo := types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: other, IsGroup: true}, ID: "V1", Timestamp: time.Now()}
			if !e.persistMessage(voteInfo, testPollVoteUpdate("P1", true, chat.String(), tc.pollFrom.String())) {
				t.Fatal("un voto ajeno no puede romper la sincronización")
			}
			if _, _, voters := testPollVoteCount(t, e, chat.String(), "P1"); voters != 0 {
				t.Fatalf("un tercero con FromMe=true contó como votante: %d", voters)
			}
		})
	}
}

func TestPollOwnVoteOnReceivedPollStillCounts(t *testing.T) {
	e := richEngine(t)
	addHashVote(e, "A")
	chat := types.NewJID("123", types.GroupServer)
	author := types.NewJID("111", types.DefaultUserServer)
	own := types.NewJID("999", types.DefaultUserServer)
	pollInfo := types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: author, IsGroup: true}, ID: "P1", Timestamp: time.Now()}
	if !e.persistMessage(pollInfo, testPollCreationMsg("¿Qué?", "A", "B")) {
		t.Fatal("no se guardó la encuesta")
	}
	// Votamos nosotros una encuesta ajena: PollCreationMessageKey.FromMe=false.
	voteInfo := types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: own, IsGroup: true, IsFromMe: true}, ID: "V1", Timestamp: time.Now()}
	update := testPollVoteUpdate("P1", false, chat.String(), author.String())
	if !e.persistMessage(voteInfo, update) {
		t.Fatal("el voto propio no puede detener la sincronización")
	}
	a, _, voters := testPollVoteCount(t, e, chat.String(), "P1")
	if voters != 1 || a != 1 {
		t.Fatalf("voto propio en encuesta ajena: A=%d votantes=%d", a, voters)
	}
}
