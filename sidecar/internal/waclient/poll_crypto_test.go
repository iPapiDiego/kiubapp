package waclient

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"fmt"
	"sync/atomic"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

var cryptoDBSeq atomic.Int64

// newMemoryWA crea una cuenta whatsmeow real con su almacén SQLite en memoria.
func newMemoryWA(t *testing.T, pn, lid types.JID) *whatsmeow.Client {
	t.Helper()
	dsn := fmt.Sprintf("file:wa_%d_%d?mode=memory&cache=shared&_pragma=foreign_keys(1)", time.Now().UnixNano(), cryptoDBSeq.Add(1))
	db, err := sql.Open("sqlite3", dsn)
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	container := sqlstore.NewWithDB(db, "sqlite3", nil)
	if err := container.Upgrade(context.Background()); err != nil {
		t.Fatal(err)
	}
	device := container.NewDevice()
	device.ID = &pn
	device.LID = lid
	device.Account = &waAdv.ADVSignedDeviceIdentity{Details: []byte{1}, AccountSignature: make([]byte, 64), AccountSignatureKey: make([]byte, 32), DeviceSignature: make([]byte, 64)}
	if err := container.PutDevice(context.Background(), device); err != nil {
		t.Fatal(err)
	}
	if err := container.LIDMap.PutLIDMapping(context.Background(), lid, pn); err != nil {
		t.Fatal(err)
	}
	cli := whatsmeow.NewClient(device, nil)
	t.Cleanup(func() { _ = container.Close() })
	return cli
}

func linkLID(t *testing.T, cli *whatsmeow.Client, lid, pn types.JID) {
	t.Helper()
	if err := cli.Store.LIDs.PutLIDMapping(context.Background(), lid, pn); err != nil {
		t.Fatal(err)
	}
}

func cryptoClient(t *testing.T, cli *whatsmeow.Client) *Client {
	t.Helper()
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	c.client = &whatsmeowConnection{cli}
	return c
}

func putMessageSecret(t *testing.T, cli *whatsmeow.Client, chat, sender types.JID, id string, secret []byte) {
	t.Helper()
	if err := cli.Store.MsgSecrets.PutMessageSecret(context.Background(), chat, sender, types.MessageID(id), secret); err != nil {
		t.Fatal(err)
	}
}

func newPollSecret(t *testing.T, tag string) []byte {
	t.Helper()
	body, err := buildPollBody("¿Qué? "+tag, []string{"A", "B"}, true)
	if err != nil {
		t.Fatal(err)
	}
	return body.GetMessageContextInfo().GetMessageSecret()
}

func putCryptoPoll(t *testing.T, c *Client, msg store.Message) {
	t.Helper()
	msg.Kind = "poll"
	msg.Poll = &store.Poll{Question: "¿Qué?", Options: []store.PollOption{{Name: "A"}, {Name: "B"}}, Multiple: true}
	if msg.Timestamp == 0 {
		msg.Timestamp = 1
	}
	if err := c.chats.PutMessage(msg); err != nil {
		t.Fatal(err)
	}
}

func cryptoVote(t *testing.T, c *Client, cli *whatsmeow.Client, jid types.JID, pollID string, indices ...int) *waE2E.PollUpdateMessage {
	t.Helper()
	var sent *waE2E.Message
	net := &pollNet{
		encrypt: cli.EncryptPollVote,
		send: func(_ context.Context, _ types.JID, msg *waE2E.Message, _ ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
			sent = proto.Clone(msg).(*waE2E.Message)
			return whatsmeow.SendResponse{}, nil
		},
		resolve: func(ctx context.Context, jid types.JID, m store.Message) (types.JID, types.JID, error) {
			return c.resolvePollVoteTarget(ctx, cli, jid, m)
		},
	}
	args := protocol.SendArgs{MessageID: proto.String(pollID), VoteOptions: indices}
	if _, err := c.votePollWith(context.Background(), jid, args, net); err != nil {
		t.Fatalf("votar %s: %v", pollID, err)
	}
	if sent == nil || sent.GetPollUpdateMessage() == nil {
		t.Fatal("no se construyó el voto")
	}
	return sent.GetPollUpdateMessage()
}

func cryptoDecrypt(t *testing.T, cli *whatsmeow.Client, info types.MessageInfo, update *waE2E.PollUpdateMessage) *waE2E.PollVoteMessage {
	t.Helper()
	vote, err := cli.DecryptPollVote(context.Background(), &events.Message{Info: info, Message: &waE2E.Message{PollUpdateMessage: update}})
	if err != nil {
		t.Fatalf("descifrar voto: %v", err)
	}
	return vote
}

func assertVoteOption(t *testing.T, vote *waE2E.PollVoteMessage, name string) {
	t.Helper()
	sum := sha256.Sum256([]byte(name))
	if len(vote.GetSelectedOptions()) != 1 || !bytes.Equal(vote.GetSelectedOptions()[0], sum[:]) {
		t.Fatalf("voto inesperado: %x", vote.GetSelectedOptions())
	}
}

func pollVoteInfo(chat, sender types.JID, group bool) types.MessageInfo {
	return types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: sender, IsGroup: group}, ID: "VOTE"}
}

func TestVotePollCryptoGroupPNAndLID(t *testing.T) {
	aPN, aLID := types.NewJID("34600000001", types.DefaultUserServer), types.NewJID("111111111111111", types.HiddenUserServer)
	bPN, bLID := types.NewJID("34600000002", types.DefaultUserServer), types.NewJID("222222222222222", types.HiddenUserServer)
	cliA, cliB := newMemoryWA(t, aPN, aLID), newMemoryWA(t, bPN, bLID)
	linkLID(t, cliB, aLID, aPN)
	linkLID(t, cliA, bLID, bPN)
	c := cryptoClient(t, cliB)

	groupPN := types.NewJID("1001", types.GroupServer)
	s1 := newPollSecret(t, "gpn")
	putMessageSecret(t, cliA, groupPN, aPN, "P1", s1)
	putMessageSecret(t, cliB, groupPN, aPN, "P1", s1)
	putCryptoPoll(t, c, store.Message{ID: "P1", ChatJID: groupPN.String(), SenderJID: aPN.String(), PollAuthor: aPN.String()})
	u1 := cryptoVote(t, c, cliB, groupPN, "P1", 0)
	if k := u1.GetPollCreationMessageKey(); k.GetParticipant() != aPN.String() || k.GetRemoteJID() != groupPN.String() || k.GetFromMe() {
		t.Fatalf("clave grupo PN: %+v", k)
	}
	assertVoteOption(t, cryptoDecrypt(t, cliA, pollVoteInfo(groupPN, bPN, true), u1), "A")

	groupLID := types.NewJID("1002", types.GroupServer)
	s2 := newPollSecret(t, "glid")
	putMessageSecret(t, cliA, groupLID, aLID, "P2", s2)
	putMessageSecret(t, cliB, groupLID, aLID, "P2", s2)
	putCryptoPoll(t, c, store.Message{ID: "P2", ChatJID: groupLID.String(), SenderJID: aPN.String(), PollAuthor: aLID.String()})
	u2 := cryptoVote(t, c, cliB, groupLID, "P2", 1)
	if k := u2.GetPollCreationMessageKey(); k.GetParticipant() != aLID.String() || k.GetFromMe() {
		t.Fatalf("clave grupo LID: %+v", k)
	}
	assertVoteOption(t, cryptoDecrypt(t, cliA, pollVoteInfo(groupLID, bLID, true), u2), "B")

	// Encuesta antigua sin autor guardado: se resuelve LID↔número por el secreto.
	s3 := newPollSecret(t, "glid-old")
	putMessageSecret(t, cliA, groupLID, aLID, "P3", s3)
	putMessageSecret(t, cliB, groupLID, aLID, "P3", s3)
	putCryptoPoll(t, c, store.Message{ID: "P3", ChatJID: groupLID.String(), SenderJID: aPN.String()})
	u3 := cryptoVote(t, c, cliB, groupLID, "P3", 0)
	if k := u3.GetPollCreationMessageKey(); k.GetParticipant() != aLID.String() {
		t.Fatalf("autor antiguo no resuelto a LID: %+v", k)
	}
	assertVoteOption(t, cryptoDecrypt(t, cliA, pollVoteInfo(groupLID, bLID, true), u3), "A")
}

func TestVotePollCryptoDirectPNAndLID(t *testing.T) {
	aPN, aLID := types.NewJID("34600000001", types.DefaultUserServer), types.NewJID("111111111111111", types.HiddenUserServer)
	bPN, bLID := types.NewJID("34600000002", types.DefaultUserServer), types.NewJID("222222222222222", types.HiddenUserServer)
	cliA, cliB := newMemoryWA(t, aPN, aLID), newMemoryWA(t, bPN, bLID)
	linkLID(t, cliB, aLID, aPN)
	linkLID(t, cliA, bLID, bPN)
	c := cryptoClient(t, cliB)

	s4 := newPollSecret(t, "dpn")
	putMessageSecret(t, cliA, bPN, aPN, "P4", s4)
	putMessageSecret(t, cliB, aPN, aPN, "P4", s4)
	putCryptoPoll(t, c, store.Message{ID: "P4", ChatJID: aPN.String(), SenderJID: aPN.String(), PollAuthor: aPN.String()})
	u4 := cryptoVote(t, c, cliB, aPN, "P4", 0)
	if k := u4.GetPollCreationMessageKey(); k.GetRemoteJID() != aPN.String() || k.GetFromMe() || k.GetParticipant() != "" {
		t.Fatalf("clave directo PN: %+v", k)
	}
	assertVoteOption(t, cryptoDecrypt(t, cliA, pollVoteInfo(bPN, bPN, false), u4), "A")

	s5 := newPollSecret(t, "dlid")
	putMessageSecret(t, cliA, bLID, aLID, "P5", s5)
	putMessageSecret(t, cliB, aLID, aLID, "P5", s5)
	putCryptoPoll(t, c, store.Message{ID: "P5", ChatJID: aPN.String(), OriginalChatJID: aLID.String(), SenderJID: aPN.String(), PollAuthor: aLID.String()})
	u5 := cryptoVote(t, c, cliB, aPN, "P5", 1)
	if k := u5.GetPollCreationMessageKey(); k.GetRemoteJID() != aLID.String() || k.GetFromMe() {
		t.Fatalf("clave directo LID: %+v", k)
	}
	assertVoteOption(t, cryptoDecrypt(t, cliA, pollVoteInfo(bLID, bLID, false), u5), "B")

	// Antigua directa LID sin autor guardado pero con chat original LID.
	s6 := newPollSecret(t, "dlid-old")
	putMessageSecret(t, cliA, bLID, aLID, "P6", s6)
	putMessageSecret(t, cliB, aLID, aLID, "P6", s6)
	putCryptoPoll(t, c, store.Message{ID: "P6", ChatJID: aPN.String(), OriginalChatJID: aLID.String(), SenderJID: aPN.String()})
	u6 := cryptoVote(t, c, cliB, aPN, "P6", 0)
	if k := u6.GetPollCreationMessageKey(); k.GetRemoteJID() != aLID.String() {
		t.Fatalf("antigua directo LID: %+v", k)
	}
	assertVoteOption(t, cryptoDecrypt(t, cliA, pollVoteInfo(bLID, bLID, false), u6), "A")
}

func TestVotePollCryptoOwnPoll(t *testing.T) {
	aPN, aLID := types.NewJID("34600000001", types.DefaultUserServer), types.NewJID("111111111111111", types.HiddenUserServer)
	bPN, bLID := types.NewJID("34600000002", types.DefaultUserServer), types.NewJID("222222222222222", types.HiddenUserServer)
	cliA, cliB := newMemoryWA(t, aPN, aLID), newMemoryWA(t, bPN, bLID)
	cPN, cLID := types.NewJID("34600000003", types.DefaultUserServer), types.NewJID("333333333333333", types.HiddenUserServer)
	cliC := newMemoryWA(t, cPN, cLID)
	linkLID(t, cliA, bLID, bPN)
	linkLID(t, cliC, bLID, bPN)
	c := cryptoClient(t, cliB)

	groupPN := types.NewJID("2001", types.GroupServer)
	s7 := newPollSecret(t, "own-gpn")
	putMessageSecret(t, cliB, groupPN, bPN, "P7", s7)
	putMessageSecret(t, cliC, groupPN, bPN, "P7", s7)
	putCryptoPoll(t, c, store.Message{ID: "P7", ChatJID: groupPN.String(), SenderJID: bPN.String(), FromMe: true})
	u7 := cryptoVote(t, c, cliB, groupPN, "P7", 0)
	if k := u7.GetPollCreationMessageKey(); !k.GetFromMe() || k.GetParticipant() != bPN.String() {
		t.Fatalf("clave propia grupo PN: %+v", k)
	}
	assertVoteOption(t, cryptoDecrypt(t, cliC, pollVoteInfo(groupPN, bPN, true), u7), "A")

	groupLID := types.NewJID("2002", types.GroupServer)
	s8 := newPollSecret(t, "own-glid")
	putMessageSecret(t, cliB, groupLID, bLID, "P8", s8)
	putMessageSecret(t, cliC, groupLID, bLID, "P8", s8)
	putCryptoPoll(t, c, store.Message{ID: "P8", ChatJID: groupLID.String(), SenderJID: bPN.String(), FromMe: true})
	u8 := cryptoVote(t, c, cliB, groupLID, "P8", 1)
	if k := u8.GetPollCreationMessageKey(); !k.GetFromMe() || k.GetParticipant() != bLID.String() {
		t.Fatalf("clave propia grupo LID: %+v", k)
	}
	assertVoteOption(t, cryptoDecrypt(t, cliC, pollVoteInfo(groupLID, bLID, true), u8), "B")

	s9 := newPollSecret(t, "own-dlid")
	putMessageSecret(t, cliB, aLID, bLID, "P9", s9)
	putMessageSecret(t, cliA, bLID, bLID, "P9", s9)
	putCryptoPoll(t, c, store.Message{ID: "P9", ChatJID: aPN.String(), OriginalChatJID: aLID.String(), SenderJID: bPN.String(), FromMe: true})
	u9 := cryptoVote(t, c, cliB, aPN, "P9", 0)
	if k := u9.GetPollCreationMessageKey(); !k.GetFromMe() || k.GetRemoteJID() != aLID.String() || k.GetParticipant() != "" {
		t.Fatalf("clave propia directo LID: %+v", k)
	}
	assertVoteOption(t, cryptoDecrypt(t, cliA, pollVoteInfo(bLID, bLID, false), u9), "A")
}

func TestReceiveFromMeVoteFromPhone(t *testing.T) {
	bPN, bLID := types.NewJID("34600000002", types.DefaultUserServer), types.NewJID("222222222222222", types.HiddenUserServer)
	phone := newMemoryWA(t, bPN, bLID)
	sidecarWA := newMemoryWA(t, bPN, bLID)
	c := cryptoClient(t, sidecarWA)
	ctx := context.Background()

	// Teléfono creó la encuesta en un grupo PN y votó con su número, pero el
	// evento del voto llega a este equipo con el LID (caso del TODO de whatsmeow).
	groupPN := types.NewJID("3001", types.GroupServer)
	s10 := newPollSecret(t, "phone-pn")
	putMessageSecret(t, phone, groupPN, bPN, "P10", s10)
	putMessageSecret(t, sidecarWA, groupPN, bPN, "P10", s10)
	putCryptoPoll(t, c, store.Message{ID: "P10", ChatJID: groupPN.String(), SenderJID: bPN.String(), PollAuthor: bPN.String(), FromMe: true})
	voteMsg := &waE2E.PollVoteMessage{SelectedOptions: [][]byte{testHashBytes("A")}}
	update10, err := phone.EncryptPollVote(ctx, &types.MessageInfo{MessageSource: types.MessageSource{Chat: groupPN, Sender: bPN, IsFromMe: true, IsGroup: true}, ID: "P10"}, voteMsg)
	if err != nil {
		t.Fatal(err)
	}
	info10 := types.MessageInfo{MessageSource: types.MessageSource{Chat: groupPN, Sender: bLID, IsFromMe: true, IsGroup: true}, ID: "V10"}
	if _, directErr := sidecarWA.DecryptPollVote(ctx, &events.Message{Info: info10, Message: &waE2E.Message{PollUpdateMessage: update10}}); directErr == nil {
		t.Fatal("el caso TODO de whatsmeow debía fallar antes del reintento")
	}
	got10, err := c.decryptPollVote(info10, &waE2E.Message{PollUpdateMessage: update10})
	if err != nil {
		t.Fatalf("voto FromMe PN con evento LID: %v", err)
	}
	assertVoteOption(t, got10, "A")

	// Al revés: encuesta de grupo LID y evento del voto con el número.
	groupLID := types.NewJID("3002", types.GroupServer)
	s11 := newPollSecret(t, "phone-lid")
	putMessageSecret(t, phone, groupLID, bLID, "P11", s11)
	putMessageSecret(t, sidecarWA, groupLID, bLID, "P11", s11)
	putCryptoPoll(t, c, store.Message{ID: "P11", ChatJID: groupLID.String(), SenderJID: bPN.String(), PollAuthor: bLID.String(), FromMe: true})
	update11, err := phone.EncryptPollVote(ctx, &types.MessageInfo{MessageSource: types.MessageSource{Chat: groupLID, Sender: bLID, IsFromMe: true, IsGroup: true}, ID: "P11"}, voteMsg)
	if err != nil {
		t.Fatal(err)
	}
	info11 := types.MessageInfo{MessageSource: types.MessageSource{Chat: groupLID, Sender: bPN, IsFromMe: true, IsGroup: true}, ID: "V11"}
	got11, err := c.decryptPollVote(info11, &waE2E.Message{PollUpdateMessage: update11})
	if err != nil {
		t.Fatalf("voto FromMe LID con evento PN: %v", err)
	}
	assertVoteOption(t, got11, "A")
}

func testHashBytes(name string) []byte {
	sum := sha256.Sum256([]byte(name))
	return sum[:]
}
