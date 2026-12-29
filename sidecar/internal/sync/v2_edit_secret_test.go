package sync

import (
	"errors"
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func v2Secret(target string, kind waE2E.SecretEncryptedMessage_SecretEncType) *waE2E.Message {
	return &waE2E.Message{SecretEncryptedMessage: &waE2E.SecretEncryptedMessage{
		TargetMessageKey: v2Key(target), SecretEncType: kind.Enum(), EncPayload: []byte("inventado"), EncIV: []byte("iv"),
	}}
}

// v2Plain son las dos formas posibles del contenido descifrado de una edición.
func v2Plain(target, text string) map[string]*waE2E.Message {
	return map[string]*waE2E.Message{
		"contenido directo": v2Text(text),
		"con protocolo":     v2Edit(target, text, v2At(20)),
	}
}

func v2Original(t *testing.T) (*store.Store, *Engine, *[]capturedEvent) {
	t.Helper()
	s, en, seen := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("original"))
	return s, en, seen
}

// v2Untouched exige que solo exista el original, sin cambios en la fila.
func v2Untouched(t *testing.T, s *store.Store) {
	t.Helper()
	page, err := s.ListMessages(v2Ana.String(), 50, nil)
	if err != nil || len(page.Messages) != 1 {
		t.Fatalf("filas = %+v %v", page.Messages, err)
	}
	c := v2Chat(t, s, v2Ana)
	if c.Unread != 1 || v2Preview(c) != "original" || c.Last.ID != "m1" {
		t.Fatalf("chat = %+v vista previa %q", c, v2Preview(c))
	}
}

func TestV2C5EdicionCifradaSeAplicaAlOriginal(t *testing.T) {
	for name, plain := range v2Plain("m1", "corregido") {
		t.Run(name, func(t *testing.T) {
			s, en, seen := v2Original(t)
			en.DecryptEdit = func(*events.Message) (*waE2E.Message, error) { return plain, nil }
			v2In(en, v2Ana, v2Ana, "e1", v2At(20), v2Secret("m1", waE2E.SecretEncryptedMessage_MESSAGE_EDIT))
			m := v2Msg(t, s, v2Ana, "m1")
			if v2Body(m) != "corregido" || !m.Edited || m.Kind != "text" {
				t.Fatalf("original = %+v texto %q", m, v2Body(m))
			}
			v2Absent(t, s, v2Ana, "e1")
			if c := v2Chat(t, s, v2Ana); c.Unread != 1 || v2Preview(c) != "corregido" {
				t.Fatalf("chat = %+v vista previa %q", c, v2Preview(c))
			}
			if v2Live(*seen, "m1") != 1 {
				t.Fatal("la edición no debe volver a avisar")
			}
		})
	}
}

func TestV2C5EdicionCifradaDeOtroAutorNoSeAplica(t *testing.T) {
	s, en, _ := v2Original(t)
	en.DecryptEdit = func(*events.Message) (*waE2E.Message, error) { return v2Edit("m1", "falso", v2At(20)), nil }
	v2In(en, v2Ana, v2Luis, "e1", v2At(20), v2Secret("m1", waE2E.SecretEncryptedMessage_MESSAGE_EDIT))
	v2Untouched(t, s)
}

func TestV2C5SinDescifrarNoCreaFila(t *testing.T) {
	cases := map[string]func(*events.Message) (*waE2E.Message, error){
		"error":           func(*events.Message) (*waE2E.Message, error) { return nil, errors.New("sin clave") },
		"vacío":           func(*events.Message) (*waE2E.Message, error) { return nil, nil },
		"sin descifrador": nil,
	}
	for name, decrypt := range cases {
		t.Run(name, func(t *testing.T) {
			s, en, _ := v2Original(t)
			en.DecryptEdit = decrypt
			v2In(en, v2Ana, v2Ana, "e1", v2At(20), v2Secret("m1", waE2E.SecretEncryptedMessage_MESSAGE_EDIT))
			v2Untouched(t, s)
		})
	}
}

func TestV2C5OtrosTiposCifradosNoCreanFila(t *testing.T) {
	for _, kind := range []waE2E.SecretEncryptedMessage_SecretEncType{
		waE2E.SecretEncryptedMessage_POLL_EDIT, waE2E.SecretEncryptedMessage_POLL_ADD_OPTION,
		waE2E.SecretEncryptedMessage_EVENT_EDIT, waE2E.SecretEncryptedMessage_MESSAGE_SCHEDULE,
	} {
		t.Run(kind.String(), func(t *testing.T) {
			s, en, _ := v2Original(t)
			en.DecryptEdit = func(*events.Message) (*waE2E.Message, error) { return v2Text("otra cosa"), nil }
			v2In(en, v2Ana, v2Ana, "x1", v2At(20), v2Secret("m1", kind))
			v2Untouched(t, s)
		})
	}
}

// v2Wrapped es un WebMessageInfo editado, con o sin ProtocolMessage dentro.
func v2Wrapped(withProtocol bool) (*waWeb.WebMessageInfo, string) {
	id, inner := "m1", v2Text("corregido")
	if withProtocol {
		id, inner = "e1", v2Edit("m1", "corregido", v2At(20))
	}
	return v2Web(id, v2At(20), &waE2E.Message{EditedMessage: &waE2E.FutureProofMessage{Message: inner}}), id
}

func TestV2C8HistorialEditado(t *testing.T) {
	for name, withProtocol := range map[string]bool{"con ProtocolMessage": true, "sin ProtocolMessage": false} {
		for _, existed := range []bool{true, false} {
			t.Run(name+map[bool]string{true: " con original", false: " sin original"}[existed], func(t *testing.T) {
				s, en, _ := v2Engine(t)
				if existed {
					en.Handle(v2History(v2Ana, v2Web("m1", v2At(10), v2Text("original"))))
				}
				web, webID := v2Wrapped(withProtocol)
				en.Handle(v2History(v2Ana, web))
				m := v2Msg(t, s, v2Ana, "m1")
				if v2Body(m) != "corregido" || !m.Edited || m.Kind != "text" {
					t.Fatalf("mensaje = %+v texto %q", m, v2Body(m))
				}
				if webID != "m1" {
					v2Absent(t, s, v2Ana, webID)
				}
				page, err := s.ListMessages(v2Ana.String(), 50, nil)
				if err != nil || len(page.Messages) != 1 {
					t.Fatalf("filas = %+v %v", page.Messages, err)
				}
			})
		}
	}
}

func TestV2C8HistorialEditadoEnBloqueBajoDemanda(t *testing.T) {
	s, en, _ := v2Engine(t)
	web, _ := v2Wrapped(false)
	block := v2History(types.NewJID("111", types.DefaultUserServer), web)
	block.Data.SyncType = waHistorySync.HistorySync_ON_DEMAND.Enum()
	block.Data.Progress = proto.Uint32(0)
	en.Handle(block)
	if m := v2Msg(t, s, v2Ana, "m1"); v2Body(m) != "corregido" || !m.Edited {
		t.Fatalf("mensaje = %+v", m)
	}
}
