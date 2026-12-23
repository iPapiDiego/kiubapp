package sync

import (
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"strings"
	"testing"
	"time"
	"whatsapp-app/sidecar/internal/store"
)

func TestHistorySyncBlob(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	e := Engine{Store: s, Emit: func(string, any) {}}
	if s.HistoryState() != "missing" {
		t.Fatal("initial marker")
	}
	makeChunk := func(typ waHistorySync.HistorySync_HistorySyncType, progress uint32) *events.HistorySync {
		blob := &waHistorySync.HistorySync{SyncType: typ.Enum(), Progress: proto.Uint32(progress), Conversations: []*waHistorySync.Conversation{{ID: proto.String("123@s.whatsapp.net"), Name: proto.String("Prueba"), UnreadCount: proto.Uint32(2), Messages: []*waHistorySync.HistorySyncMsg{{Message: &waWeb.WebMessageInfo{Key: &waCommon.MessageKey{ID: proto.String("id1")}, MessageTimestamp: proto.Uint64(uint64(time.Now().Unix())), Message: &waE2E.Message{EphemeralMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{Conversation: proto.String("hola")}}}}}}}}}
		data, err := proto.Marshal(blob)
		if err != nil {
			t.Fatal(err)
		}
		decoded := &waHistorySync.HistorySync{}
		if err = proto.Unmarshal(data, decoded); err != nil {
			t.Fatal(err)
		}
		return &events.HistorySync{Data: decoded}
	}
	e.Handle(makeChunk(waHistorySync.HistorySync_RECENT, 100))
	if s.HistoryState() != "partial" {
		t.Fatal("recent is not complete")
	}
	chat, err := s.Get("123@s.whatsapp.net")
	if err != nil || chat.Unread != 2 || chat.Last == nil || chat.Last.Preview != "hola" {
		t.Fatal("chat missing")
	}
	m, err := s.GetMessage("123@s.whatsapp.net", "id1")
	if err != nil || m.Text == nil || *m.Text != "hola" {
		t.Fatal("message missing")
	}
	e.Handle(makeChunk(waHistorySync.HistorySync_FULL, 100))
	if s.HistoryState() != "complete" {
		t.Fatal("full completion missing")
	}
	if err = s.Clear(); err != nil || s.HistoryState() != "missing" {
		t.Fatal("logout marker")
	}
}
func TestPreviewTypesAndWrappers(t *testing.T) {
	photo := &waE2E.Message{ImageMessage: &waE2E.ImageMessage{}}
	tests := []struct {
		m    *waE2E.Message
		want string
	}{{&waE2E.Message{PollCreationMessage: &waE2E.PollCreationMessage{}}, "Encuesta"}, {&waE2E.Message{LocationMessage: &waE2E.LocationMessage{}}, "Ubicación"}, {&waE2E.Message{ContactMessage: &waE2E.ContactMessage{}}, "Contacto"}, {&waE2E.Message{EventMessage: &waE2E.EventMessage{}}, "Evento"}, {&waE2E.Message{StickerMessage: &waE2E.StickerMessage{}}, "Sticker"}, {&waE2E.Message{ViewOnceMessage: &waE2E.FutureProofMessage{Message: photo}}, "Visualización única"}, {&waE2E.Message{EphemeralMessage: &waE2E.FutureProofMessage{Message: photo}}, "📷 Foto"}, {&waE2E.Message{DocumentWithCaptionMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{DocumentMessage: &waE2E.DocumentMessage{}}}}, "📄 Documento"}, {&waE2E.Message{EditedMessage: &waE2E.FutureProofMessage{}}, "✏️ Mensaje editado"}}
	for _, tc := range tests {
		if got := preview(tc.m); got != tc.want {
			t.Fatal("unexpected preview")
		}
	}
	if n := len([]rune(preview(&waE2E.Message{Conversation: proto.String(strings.Repeat("á", 121))}))); n != 120 {
		t.Fatal("preview length")
	}
}
