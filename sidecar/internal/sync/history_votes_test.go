package sync

import (
	"crypto/sha256"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func testHash(name string) []byte {
	sum := sha256.Sum256([]byte(name))
	return sum[:]
}

func webPollCreation(id, participant string, ts uint64, names ...string) *waWeb.WebMessageInfo {
	options := make([]*waE2E.PollCreationMessage_Option, 0, len(names))
	for _, name := range names {
		options = append(options, &waE2E.PollCreationMessage_Option{OptionName: proto.String(name)})
	}
	key := &waCommon.MessageKey{ID: proto.String(id), FromMe: proto.Bool(false)}
	web := &waWeb.WebMessageInfo{
		Key:              key,
		MessageTimestamp: proto.Uint64(ts),
		Message: &waE2E.Message{PollCreationMessageV3: &waE2E.PollCreationMessage{
			Name: proto.String("¿Qué?"), Options: options, SelectableOptionsCount: proto.Uint32(1),
		}},
	}
	if participant != "" {
		web.Participant = proto.String(participant)
	}
	return web
}

// webPollVote arma la entrada de PollUpdates que cuelga del mensaje de la
// encuesta: PollUpdateMessageKey es la clave del mensaje de voto (ID del voto,
// FromMe del votante y Participant del votante en grupo).
func webPollVote(voteID, remote string, fromMe bool, participant string, senderTS int64, names ...string) *waWeb.PollUpdate {
	hashes := make([][]byte, 0, len(names))
	for _, name := range names {
		hashes = append(hashes, testHash(name))
	}
	key := &waCommon.MessageKey{ID: proto.String(voteID), FromMe: proto.Bool(fromMe)}
	if remote != "" {
		key.RemoteJID = proto.String(remote)
	}
	if participant != "" {
		key.Participant = proto.String(participant)
	}
	return &waWeb.PollUpdate{
		PollUpdateMessageKey: key,
		Vote:                 &waE2E.PollVoteMessage{SelectedOptions: hashes},
		SenderTimestampMS:    proto.Int64(senderTS),
	}
}

func TestHistoryPollUpdatesCountVotesAndResolveIdentity(t *testing.T) {
	s, err := store.OpenWithKey(t.TempDir(), store.TestKey())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	upserts := 0
	e := &Engine{Store: s, Emit: func(name string, _ any) {
		if name == "message_upsert" {
			upserts++
		}
	}, Now: time.Now}
	lid := types.NewJID("999", types.HiddenUserServer)
	pn := types.NewJID("5215512345678", types.DefaultUserServer)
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
	chat := "123@g.us"
	author := "111@s.whatsapp.net"
	poll := webPollCreation("P1", author, 100, "A", "B")
	poll.PollUpdates = []*waWeb.PollUpdate{
		// La misma persona vota primero con LID y luego cambia con su número.
		webPollVote("V1", chat, false, lid.String(), 200, "A"),
		webPollVote("V2", chat, false, pn.String(), 300, "B"),
		// Otra persona cuya LID no se puede resolver.
		webPollVote("V3", chat, false, "777@lid", 250, "A"),
		// Una tercera persona vota distinta.
		webPollVote("V4", chat, false, "888@s.whatsapp.net", 400, "A"),
	}
	conv := historyConversationWith(chat, poll)
	block := historyEvent(waHistorySync.HistorySync_RECENT, 50, conv)
	if !e.HistoryBlock(block) {
		t.Fatal("HistoryBlock devolvió false")
	}
	m, err := s.GetMessage(chat, "P1")
	if err != nil || m.Poll == nil {
		t.Fatalf("encuesta: %+v %v", m.Poll, err)
	}
	if len(m.Poll.Options) != 2 || m.Poll.Options[0].Votes != 2 || m.Poll.Options[1].Votes != 1 || m.Poll.Voters != 3 || m.Poll.Multiple {
		t.Fatalf("recuento: %+v", m.Poll)
	}
	if upserts == 0 {
		t.Fatal("no se emitió message_upsert por los votos")
	}
	// Un segundo bloque no duplica ni resucita votos viejos.
	if !e.HistoryBlock(block) {
		t.Fatal("segundo HistoryBlock devolvió false")
	}
	m, _ = s.GetMessage(chat, "P1")
	if m.Poll.Options[0].Votes != 2 || m.Poll.Options[1].Votes != 1 || m.Poll.Voters != 3 {
		t.Fatalf("tras repetir historial: %+v", m.Poll)
	}
}

func TestHistoryPollVotesDirectUsesChatAndFromMe(t *testing.T) {
	s, err := store.OpenWithKey(t.TempDir(), store.TestKey())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	e := &Engine{Store: s, Emit: func(string, any) {}, Now: time.Now}
	chat := "222@s.whatsapp.net"
	poll := webPollCreation("P1", chat, 100, "A", "B")
	poll.PollUpdates = []*waWeb.PollUpdate{
		webPollVote("V1", chat, true, "", 200, "A"),
		webPollVote("V2", chat, false, "", 300, "B"),
	}
	if !e.HistoryBlock(historyEvent(waHistorySync.HistorySync_RECENT, 50, historyConversationWith(chat, poll))) {
		t.Fatal("HistoryBlock devolvió false")
	}
	m, err := s.GetMessage(chat, "P1")
	if err != nil || m.Poll == nil || m.Poll.Options[0].Votes != 1 || m.Poll.Options[1].Votes != 1 || m.Poll.Voters != 2 {
		t.Fatalf("votos directos: %+v %v", m.Poll, err)
	}
	if !m.Poll.Options[0].Mine {
		t.Fatalf("el voto FromMe debe ser mío: %+v", m.Poll.Options)
	}
}

func TestHistoryOlderVoteDoesNotOverrideNewerLiveVote(t *testing.T) {
	s, err := store.OpenWithKey(t.TempDir(), store.TestKey())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	e := &Engine{Store: s, Emit: func(string, any) {}, Now: time.Now}
	chat := "123@g.us"
	author := "111@s.whatsapp.net"
	voter := "5215512345678@s.whatsapp.net"
	poll := webPollCreation("P1", author, 100, "A", "B")
	if !e.HistoryBlock(historyEvent(waHistorySync.HistorySync_RECENT, 50, historyConversationWith(chat, poll))) {
		t.Fatal("no se guardó la encuesta")
	}
	if _, err := s.PutPollVote(chat, "P1", voter, [][]byte{testHash("B")}, 500, false); err != nil {
		t.Fatal(err)
	}
	pollOld := webPollCreation("P1", author, 100, "A", "B")
	pollOld.PollUpdates = []*waWeb.PollUpdate{webPollVote("V1", chat, false, voter, 300, "A")}
	if !e.HistoryBlock(historyEvent(waHistorySync.HistorySync_RECENT, 50, historyConversationWith(chat, pollOld))) {
		t.Fatal("el historial viejo no puede romper")
	}
	m, err := s.GetMessage(chat, "P1")
	if err != nil || m.Poll == nil || m.Poll.Options[0].Votes != 0 || m.Poll.Options[1].Votes != 1 || m.Poll.Voters != 1 {
		t.Fatalf("el voto en vivo más nuevo fue pisado: %+v %v", m.Poll, err)
	}
}

func TestHistoryPollVoteWithoutPollIsIgnored(t *testing.T) {
	s, err := store.OpenWithKey(t.TempDir(), store.TestKey())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	e := &Engine{Store: s, Emit: func(string, any) {}, Now: time.Now}
	orphan := &waWeb.WebMessageInfo{
		Key:              &waCommon.MessageKey{ID: proto.String("NOEXISTE"), FromMe: proto.Bool(false)},
		MessageTimestamp: proto.Uint64(110),
		PollUpdates:      []*waWeb.PollUpdate{webPollVote("V1", "", false, "", 100, "A")},
	}
	conv := historyConversationWith("123@s.whatsapp.net", orphan)
	if !e.HistoryBlock(historyEvent(waHistorySync.HistorySync_RECENT, 50, conv)) {
		t.Fatal("un voto sin encuesta no debe romper el historial")
	}
	page, err := s.ListMessages("123@s.whatsapp.net", 10, nil)
	if err != nil || len(page.Messages) != 0 {
		t.Fatalf("un voto no es un mensaje: %+v %v", page.Messages, err)
	}
}
