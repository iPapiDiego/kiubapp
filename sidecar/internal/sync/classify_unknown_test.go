package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"whatsapp-app/sidecar/internal/store"
)

func TestNonContentOnlyRequiresAllFieldsKnown(t *testing.T) {
	rawUnknown := &waE2E.Message{MessageContextInfo: &waE2E.MessageContextInfo{}}
	rawUnknown.ProtoReflect().SetUnknown(protoreflect.RawFields{0xa0, 0x1f, 0x01})
	cases := []struct {
		name    string
		message *waE2E.Message
		ignored bool
		kind    string
		preview string
	}{
		{"message context only", &waE2E.Message{MessageContextInfo: &waE2E.MessageContextInfo{}}, true, "", store.UnsupportedPreview},
		{"sender key and context", &waE2E.Message{SenderKeyDistributionMessage: &waE2E.SenderKeyDistributionMessage{}, MessageContextInfo: &waE2E.MessageContextInfo{}}, true, "", store.UnsupportedPreview},
		{"empty", &waE2E.Message{}, true, "", store.UnsupportedPreview},
		{"unknown content and context", &waE2E.Message{PlaceholderMessage: &waE2E.PlaceholderMessage{}, MessageContextInfo: &waE2E.MessageContextInfo{}}, false, "unsupported", store.UnsupportedPreview},
		{"raw unknown and context", rawUnknown, false, "unsupported", store.UnsupportedPreview},
		{"text with metadata", &waE2E.Message{Conversation: proto.String("hola"), MessageContextInfo: &waE2E.MessageContextInfo{}, SenderKeyDistributionMessage: &waE2E.SenderKeyDistributionMessage{}}, false, "text", "hola"},
	}
	for _, tc := range cases {
		classified := classifyMessage(tc.message)
		if classified.Ignored != tc.ignored || classified.Kind != tc.kind || classified.Preview != tc.preview {
			t.Fatalf("%s: unexpected classification %+v", tc.name, classified)
		}
		if isControlMessage(tc.message) != tc.ignored {
			t.Fatalf("%s: control flag mismatch", tc.name)
		}
	}
}

func TestUnknownWithContextIsStoredAndCounted(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	e := Engine{Store: s, Emit: func(string, any) {}}
	group := types.NewJID("123", types.GroupServer)
	sender := types.NewJID("51912942303", types.DefaultUserServer)
	info := func(id string, ts int64) types.MessageInfo {
		return types.MessageInfo{
			MessageSource: types.MessageSource{Chat: group, Sender: sender, IsGroup: true},
			ID:            id, Timestamp: time.Unix(ts, 0),
		}
	}
	e.Handle(&events.Message{Info: info("mystery", 100), Message: &waE2E.Message{PlaceholderMessage: &waE2E.PlaceholderMessage{}, MessageContextInfo: &waE2E.MessageContextInfo{}}})
	chat, err := s.Get(group.String())
	if err != nil || chat.Last == nil || chat.Last.ID != "mystery" || chat.Last.Preview != store.UnsupportedPreview || chat.Unread != 1 {
		t.Fatalf("unknown message not counted: %+v, %v", chat, err)
	}
	stored, err := s.GetMessage(group.String(), "mystery")
	if err != nil || stored.Kind != "unsupported" || stored.Text != nil || stored.Caption != nil {
		t.Fatalf("unknown message not stored: %+v, %v", stored, err)
	}
	e.Handle(&events.Message{Info: info("text", 200), Message: &waE2E.Message{Conversation: proto.String("mira"), MessageContextInfo: &waE2E.MessageContextInfo{}, SenderKeyDistributionMessage: &waE2E.SenderKeyDistributionMessage{}}})
	chat, err = s.Get(group.String())
	if err != nil || chat.Last == nil || chat.Last.ID != "text" || chat.Last.Preview != "mira" || chat.Unread != 2 {
		t.Fatalf("text with metadata not counted: %+v, %v", chat, err)
	}
	e.Handle(&events.Message{Info: info("context", 300), Message: &waE2E.Message{MessageContextInfo: &waE2E.MessageContextInfo{}}})
	chat, err = s.Get(group.String())
	if err != nil || chat.Last == nil || chat.Last.ID != "text" || chat.Last.Preview != "mira" || chat.Unread != 2 {
		t.Fatalf("metadata-only changed chat: %+v, %v", chat, err)
	}
	if _, err = s.GetMessage(group.String(), "context"); err == nil {
		t.Fatal("metadata-only message stored")
	}
}
