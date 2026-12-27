// RUTA FINAL: sidecar/internal/sync/rich_receive_test.go
// Al colocar: copiar sin el sufijo .txt. Contrato en .pipeline/logs/v160-t3g-pruebas.md
package sync

import (
	"crypto/sha256"
	"errors"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func richEngine(t *testing.T) *Engine {
	t.Helper()
	s, err := store.OpenWithKey(t.TempDir(), store.TestKey())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return &Engine{Store: s, Emit: func(string, any) {}, Now: time.Now}
}

func richInfo(id string) types.MessageInfo {
	jid := types.NewJID("111", types.DefaultUserServer)
	return types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, Sender: jid}, ID: id, Timestamp: time.Now()}
}

func TestReceivedLocationKeepsBoundedData(t *testing.T) {
	e := richEngine(t)
	m := e.mapMessage(richInfo("L1"), &waE2E.Message{LocationMessage: &waE2E.LocationMessage{DegreesLatitude: proto.Float64(19.4), DegreesLongitude: proto.Float64(-99.1), Name: proto.String(strings.Repeat("a", 5000)), URL: proto.String("file:///etc/passwd")}})
	if m.Location == nil || m.Location.Latitude != 19.4 || m.Location.Longitude != -99.1 || len(m.Location.Name) > 400 {
		t.Fatalf("%+v", m.Location)
	}
	bad := e.mapMessage(richInfo("L2"), &waE2E.Message{LocationMessage: &waE2E.LocationMessage{DegreesLatitude: proto.Float64(999), DegreesLongitude: proto.Float64(0)}})
	if bad.Location != nil {
		t.Fatalf("fuera de rango: %+v", bad.Location)
	}
}

func TestReceivedContactsAreParsedWithLimits(t *testing.T) {
	e := richEngine(t)
	card := &waE2E.ContactMessage{DisplayName: proto.String("Ana"), Vcard: proto.String("BEGIN:VCARD\nVERSION:3.0\nFN:Ana\nTEL;waid=34600111222:+34 600 111 222\nEND:VCARD")}
	many := []*waE2E.ContactMessage{}
	for i := 0; i < 500; i++ {
		many = append(many, card)
	}
	one := e.mapMessage(richInfo("C1"), &waE2E.Message{ContactMessage: card})
	if len(one.Contacts) != 1 || one.Contacts[0].Phones[0].WaID != "34600111222" {
		t.Fatalf("%+v", one.Contacts)
	}
	all := e.mapMessage(richInfo("C2"), &waE2E.Message{ContactsArrayMessage: &waE2E.ContactsArrayMessage{Contacts: many}})
	if len(all.Contacts) == 0 || len(all.Contacts) > 20 {
		t.Fatalf("sin tope: %d", len(all.Contacts))
	}
}

func pollMessage(names ...string) *waE2E.Message {
	options := []*waE2E.PollCreationMessage_Option{}
	for _, n := range names {
		options = append(options, &waE2E.PollCreationMessage_Option{OptionName: proto.String(n)})
	}
	return &waE2E.Message{PollCreationMessageV3: &waE2E.PollCreationMessage{Name: proto.String("¿Qué?"), Options: options, SelectableOptionsCount: proto.Uint32(1)}}
}

func TestReceivedVoteIsCountedAndUndecryptableIgnored(t *testing.T) {
	e := richEngine(t)
	e.persistMessage(richInfo("P1"), pollMessage("A", "B"))
	update := &waE2E.Message{PollUpdateMessage: &waE2E.PollUpdateMessage{PollCreationMessageKey: &waCommon.MessageKey{ID: proto.String("P1")}, SenderTimestampMS: proto.Int64(5)}}
	e.DecryptVote = func(types.MessageInfo, *waE2E.Message) (*waE2E.PollVoteMessage, error) {
		return nil, errors.New("sin secreto")
	}
	if !e.persistMessage(richInfo("V0"), update) {
		t.Fatal("un voto ilegible no puede detener la sincronización")
	}
	hash := sha256.Sum256([]byte("B"))
	e.DecryptVote = func(types.MessageInfo, *waE2E.Message) (*waE2E.PollVoteMessage, error) {
		return &waE2E.PollVoteMessage{SelectedOptions: [][]byte{hash[:]}}, nil
	}
	e.persistMessage(richInfo("V1"), update)
	m, err := e.Store.GetMessage("111@s.whatsapp.net", "P1")
	if err != nil || m.Poll == nil || m.Poll.Multiple || m.Poll.Options[1].Votes != 1 || m.Poll.Voters != 1 {
		t.Fatalf("%+v %v", m.Poll, err)
	}
	page, _ := e.Store.ListMessages("111@s.whatsapp.net", 10, nil)
	if len(page.Messages) != 1 {
		t.Fatalf("un voto no es un mensaje: %d", len(page.Messages))
	}
}

func TestReceivedPollWithHostileOptionsIsBounded(t *testing.T) {
	e := richEngine(t)
	names := []string{}
	for i := 0; i < 500; i++ {
		names = append(names, strings.Repeat("x", 2000))
	}
	m := e.mapMessage(richInfo("P2"), pollMessage(names...))
	if m.Poll == nil || len(m.Poll.Options) > 12 || len([]rune(m.Poll.Options[0].Name)) > 100 {
		t.Fatalf("sin tope: %+v", m.Poll)
	}
}
