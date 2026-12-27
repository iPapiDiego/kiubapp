package sync

import (
	"crypto/sha256"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func TestPollAuthorKeptAndFromMeVoteCounted(t *testing.T) {
	s, err := store.OpenWithKey(t.TempDir(), store.TestKey())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	e := &Engine{Store: s, Emit: func(string, any) {}, Now: time.Now}
	group := types.NewJID("123", types.GroupServer)
	lid := types.NewJID("111111111111111", types.HiddenUserServer)
	pn := types.NewJID("34600000001", types.DefaultUserServer)
	info := types.MessageInfo{MessageSource: types.MessageSource{Chat: group, Sender: lid, IsGroup: true}, ID: "P1", Timestamp: time.Now()}
	poll := &waE2E.Message{PollCreationMessageV3: &waE2E.PollCreationMessage{
		Name: proto.String("¿Qué?"), SelectableOptionsCount: proto.Uint32(1),
		Options: []*waE2E.PollCreationMessage_Option{{OptionName: proto.String("A")}, {OptionName: proto.String("B")}},
	}}
	m := e.mapMessage(info, poll)
	if m.Poll == nil || m.PollAuthor != lid.String() {
		t.Fatalf("autor original: %+v", m.PollAuthor)
	}
	m.FromMe = true
	m.SenderJID = pn.String()
	if err := s.PutMessage(m); err != nil {
		t.Fatal(err)
	}
	e.DecryptVote = func(types.MessageInfo, *waE2E.Message) (*waE2E.PollVoteMessage, error) {
		sum := sha256.Sum256([]byte("B"))
		return &waE2E.PollVoteMessage{SelectedOptions: [][]byte{sum[:]}}, nil
	}
	update := &waE2E.Message{PollUpdateMessage: &waE2E.PollUpdateMessage{
		PollCreationMessageKey: &waCommon.MessageKey{ID: proto.String("P1"), FromMe: proto.Bool(true), Participant: proto.String(lid.String())},
		SenderTimestampMS:      proto.Int64(50),
	}}
	voteInfo := types.MessageInfo{MessageSource: types.MessageSource{Chat: group, Sender: lid, IsGroup: true, IsFromMe: true}, ID: "V1", Timestamp: time.Now()}
	if !e.persistMessage(voteInfo, update) {
		t.Fatal("un voto FromMe legible no puede detener la sincronización")
	}
	got, err := s.GetMessage(group.String(), "P1")
	if err != nil || got.Poll == nil || got.Poll.Options[1].Votes != 1 || !got.Poll.Options[1].Mine || got.Poll.Voters != 1 || got.PollAuthor != lid.String() {
		t.Fatalf("voto FromMe: %+v %q %v", got.Poll, got.PollAuthor, err)
	}
}
