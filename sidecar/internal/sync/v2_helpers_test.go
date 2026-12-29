package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

// Personas y chats inventados para las pruebas TestV2.
var (
	v2Ana     = types.NewJID("111", types.DefaultUserServer)
	v2Luis    = types.NewJID("222", types.DefaultUserServer)
	v2Me      = types.NewJID("999", types.DefaultUserServer)
	v2AnaLID  = types.NewJID("70001", types.HiddenUserServer)
	v2Group   = types.NewJID("55-1", types.GroupServer)
	v2NoticeC = types.NewJID("12036", types.NewsletterServer)
)

// v2Base es reciente para que lo pendiente no nazca caducado.
var v2Base = time.Now().Unix() - 3600

func v2At(offset int64) int64 { return v2Base + offset }

// v2Wire conecta alias, cuenta propia, nombres y reloj al motor.
func v2Wire(en *Engine) {
	en.OwnJID = func() types.JID { return v2Me }
	en.ResolvePN = func(j types.JID) types.JID {
		if j.ToNonAD() == v2AnaLID {
			return v2Ana
		}
		return types.EmptyJID
	}
	en.ResolveLID = func(j types.JID) types.JID {
		if j.ToNonAD() == v2Ana {
			return v2AnaLID
		}
		return types.EmptyJID
	}
	en.Name = func(j types.JID) string {
		switch j.ToNonAD() {
		case v2Ana, v2AnaLID:
			return "Ana"
		case v2Luis:
			return "Luis"
		case v2Me:
			return "Cuentapropia"
		}
		return ""
	}
	en.Now = time.Now
}

func v2Engine(t *testing.T) (*store.Store, *Engine, *[]capturedEvent) {
	t.Helper()
	s, en, seen := captureEngine(t, nil)
	v2Wire(en)
	return s, en, seen
}

// v2Disk abre un almacén en dir para poder cerrarlo y reabrirlo.
func v2Disk(t *testing.T, dir string) (*store.Store, *Engine, *[]capturedEvent) {
	t.Helper()
	s, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	seen := &[]capturedEvent{}
	en := &Engine{Store: s, Emit: func(name string, value any) {
		data, _ := value.(map[string]any)
		*seen = append(*seen, capturedEvent{name: name, data: data})
	}}
	v2Wire(en)
	return s, en, seen
}

func v2Text(text string) *waE2E.Message { return &waE2E.Message{Conversation: proto.String(text)} }

func v2In(en *Engine, chat, sender types.JID, id string, at int64, m *waE2E.Message) {
	en.Handle(&events.Message{Info: incomingInfo(chat, sender, id, at), Message: m})
}

// v2Own es un mensaje propio enviado desde otro dispositivo.
func v2Own(en *Engine, chat types.JID, id string, at int64, m *waE2E.Message) {
	info := incomingInfo(chat, v2Me, id, at)
	info.IsFromMe = true
	en.Handle(&events.Message{Info: info, Message: m})
}

func v2ReadSelf(en *Engine, chat types.JID, ids ...types.MessageID) {
	en.Handle(&events.Receipt{
		MessageSource: types.MessageSource{Chat: chat, Sender: v2Me, IsFromMe: true, IsGroup: chat.Server == types.GroupServer},
		MessageIDs:    ids, Type: types.ReceiptTypeReadSelf, Timestamp: time.Now(),
	})
}

func v2Key(id string) *waCommon.MessageKey { return &waCommon.MessageKey{ID: proto.String(id)} }

func v2Edit(target, text string, at int64) *waE2E.Message {
	return &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(), Key: v2Key(target),
		EditedMessage: v2Text(text), TimestampMS: proto.Int64(at * 1000),
	}}
}

func v2Revoke(target string) *waE2E.Message {
	return &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_REVOKE.Enum(), Key: v2Key(target)}}
}

func v2Web(id string, at int64, m *waE2E.Message) *waWeb.WebMessageInfo {
	web := webMessage(id, uint64(at))
	web.Message = m
	return web
}

func v2History(chat types.JID, messages ...*waWeb.WebMessageInfo) *events.HistorySync {
	conversation := &waHistorySync.Conversation{ID: proto.String(chat.String())}
	for _, message := range messages {
		conversation.Messages = append(conversation.Messages, &waHistorySync.HistorySyncMsg{Message: message})
	}
	return fullHistory(conversation)
}

func v2Chat(t *testing.T, s *store.Store, chat types.JID) store.Chat {
	t.Helper()
	c, err := s.Get(chat.String())
	if err != nil {
		t.Fatalf("falta el chat %s: %v", chat, err)
	}
	return c
}

func v2Msg(t *testing.T, s *store.Store, chat types.JID, id string) store.Message {
	t.Helper()
	m, err := s.GetMessage(chat.String(), id)
	if err != nil {
		t.Fatalf("falta el mensaje %s: %v", id, err)
	}
	return m
}

func v2Body(m store.Message) string {
	if m.Text == nil {
		return ""
	}
	return *m.Text
}

func v2Preview(c store.Chat) string {
	if c.Last == nil {
		return ""
	}
	return c.Last.Preview
}

func v2Absent(t *testing.T, s *store.Store, chat types.JID, id string) {
	t.Helper()
	if m, err := s.GetMessage(chat.String(), id); err == nil {
		t.Fatalf("no debía existir %s: %+v", id, m)
	}
}

// v2Live cuenta los message_upsert en vivo (los que avisan) de un id.
func v2Live(seen []capturedEvent, id string) (n int) {
	for _, ev := range seen {
		m, ok := ev.data["message"].(store.Message)
		if ev.name == "message_upsert" && ok && m.ID == id && ev.data["live"] == true {
			n++
		}
	}
	return n
}
