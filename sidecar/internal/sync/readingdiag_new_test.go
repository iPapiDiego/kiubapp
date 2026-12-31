package sync

import (
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"testing"
	"time"
	"whatsapp-app/sidecar/internal/readingdiag"
	"whatsapp-app/sidecar/internal/store"
)

func TestReadingDiagnosticReceiptAndAppstate(t *testing.T) {
	s, e, _ := v2Engine(t)
	var logs []readingdiag.Event
	e.Diagnostic = func(v readingdiag.Event) { logs = append(logs, v) }
	v2In(e, v2Ana, v2Ana, "private-id", v2At(10), v2Text("private-content"))
	ownReceipt(e, v2Ana, "private-id", "absent-id")
	v2Unread(t, s, v2Ana, 0)
	if len(logs) != 1 || logs[0].IDs != 2 || logs[0].Known != 1 || logs[0].Before != 1 || logs[0].After != 0 || logs[0].Source != "receipt" {
		t.Fatalf("registro %+v", logs)
	}
	e.Handle(&events.Receipt{MessageSource: types.MessageSource{Chat: v2Ana, IsFromMe: true}, Type: types.ReceiptTypeRetry})
	e.Handle(&events.MarkChatAsRead{JID: v2Ana, FromFullSync: true, Action: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(false)}})
	if len(logs) != 3 || logs[1].Reason != "tipo_excluido" || logs[2].Source != "appstate" || !logs[2].FullSync || logs[2].Read {
		t.Fatalf("registros %+v", logs)
	}
}

func TestReadingDiagnosticDiscardReasons(t *testing.T) {
	s, e, _ := v2Engine(t)
	var logs []readingdiag.Event
	e.Diagnostic = func(v readingdiag.Event) { logs = append(logs, v) }
	if err := s.PutMessage(store.Message{ChatJID: v2Ana.String(), ID: "system", Timestamp: v2At(10), Kind: "system"}); err != nil {
		t.Fatal(err)
	}
	ownReceipt(e, v2Ana, "system")
	if len(logs) != 1 || logs[0].Reason != "tipo_excluido" || logs[0].Known != 1 {
		t.Fatalf("excluido=%+v", logs)
	}
	ownReceipt(e, v2Ana, "unknown")
	if logs[1].Reason != "ids_desconocidos" {
		t.Fatalf("desconocido=%+v", logs[1])
	}
	v2In(e, v2Ana, v2Ana, "first", v2At(20), v2Text("1"))
	v2In(e, v2Ana, v2Ana, "last", v2At(40), v2Text("2"))
	ownReceipt(e, v2Ana, "last")
	ownReceipt(e, v2Ana, "first")
	if logs[len(logs)-1].Reason != "anterior_cursor" {
		t.Fatalf("antiguo=%+v", logs[len(logs)-1])
	}
}

func TestReadingDiagnosticSelfTypesWithoutFlag(t *testing.T) {
	_, e, _ := v2Engine(t)
	var logs []readingdiag.Event
	e.Diagnostic = func(v readingdiag.Event) { logs = append(logs, v) }
	for _, kind := range []types.ReceiptType{types.ReceiptTypePlayedSelf, types.ReceiptTypeSender} {
		e.Handle(&events.Receipt{MessageSource: types.MessageSource{Chat: v2Ana}, Type: kind})
	}
	if len(logs) != 2 || logs[0].Kind != "played-self" || logs[1].Kind != "sender" {
		t.Fatalf("registros=%+v", logs)
	}
}

func TestReadingDiagnosticStatusAlreadySeen(t *testing.T) {
	s, e, _ := v2Engine(t)
	var logs []readingdiag.Event
	e.Diagnostic = func(v readingdiag.Event) { logs = append(logs, v) }
	now := time.Now()
	if err := s.PutStatus(v2Ana.String(), "x", store.StatusItem{ID: "private", Timestamp: now.Unix(), Kind: "text", Viewed: true}, nil, now); err != nil {
		t.Fatal(err)
	}
	e.Handle(&events.Receipt{MessageSource: types.MessageSource{Chat: types.StatusBroadcastJID, Sender: v2Me, IsFromMe: true}, MessageSender: v2Ana, Type: types.ReceiptTypeRead, MessageIDs: []types.MessageID{"private"}})
	if len(logs) != 1 || logs[0].Class != "estado" || logs[0].Known != 1 || logs[0].Reason != "sin_cambio" {
		t.Fatalf("estado=%+v", logs)
	}
}

func TestReadingDiagnosticAppStateRangeCounts(t *testing.T) {
	_, e, _ := v2Engine(t)
	var logs []readingdiag.Event
	e.Diagnostic = func(v readingdiag.Event) { logs = append(logs, v) }
	v2In(e, v2Ana, v2Ana, "private", v2At(10), v2Text("contenido"))
	r := &waSyncAction.SyncActionMessageRange{Messages: []*waSyncAction.SyncActionMessage{{Key: &waCommon.MessageKey{ID: proto.String("private")}}, {Key: &waCommon.MessageKey{ID: proto.String("unknown")}}}}
	e.Handle(&events.MarkChatAsRead{JID: v2Ana, Action: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(true), MessageRange: r}})
	if len(logs) != 1 || !logs[0].Range || logs[0].IDs != 2 || logs[0].Known != 1 {
		t.Fatalf("rango=%+v", logs)
	}
}
