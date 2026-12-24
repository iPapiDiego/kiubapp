package sync

import (
	"bytes"
	"image"
	"image/jpeg"
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func TestHistoryDoesNotBringBackWhatWasDeletedForMe(t *testing.T) {
	s, e := historyHarness(t)
	jid := types.NewJID("123", types.DefaultUserServer)
	chat := jid.String()
	// El borrado es el más reciente y trae tarjeta con miniatura.
	gone := webMessage("gone", 200)
	var thumb bytes.Buffer
	if err := jpeg.Encode(&thumb, image.NewGray(image.Rect(0, 0, 8, 8)), nil); err != nil {
		t.Fatal(err)
	}
	gone.Message = &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{
		Text: proto.String("https://example.com"), MatchedText: proto.String("https://example.com"),
		Title: proto.String("t"), JPEGThumbnail: thumb.Bytes(),
	}}
	block := fullHistory(historyConversation(chat, 0, 0, false, 0, gone, webMessage("kept", 100)))
	e.Handle(block)
	if _, _, err := s.DeleteForMe(chat, "gone"); err != nil {
		t.Fatal(err)
	}
	// La fila sin último mensaje es la que el historial volvería a rellenar.
	if _, err := s.Update(chat, func(c *store.Chat) { c.Last = nil }); err != nil {
		t.Fatal(err)
	}
	if !e.HistoryBlock(block) {
		t.Fatal("the block with a deleted message must still be stored")
	}
	if _, err := s.GetMessage(chat, "gone"); err == nil {
		t.Fatal("deleted message came back")
	}
	if _, err := s.GetMessage(chat, "kept"); err != nil {
		t.Fatal(err)
	}
	row, err := s.Get(chat)
	if err != nil || row.Last == nil || row.Last.ID != "kept" {
		t.Fatalf("chat row shows the deleted message: %+v %v", row.Last, err)
	}
}
