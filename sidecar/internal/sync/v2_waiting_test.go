package sync

import (
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

const v2WaitingPreview = "Esperando el mensaje"

func v2Lost(en *Engine, chat, sender types.JID, id string, at int64) {
	en.Handle(&events.UndecryptableMessage{Info: incomingInfo(chat, sender, id, at)})
}

func v2Waiting(t *testing.T, s *store.Store, chat types.JID, id string) {
	t.Helper()
	m := v2Msg(t, s, chat, id)
	if m.Kind != "waiting" || m.Text != nil || m.Caption != nil {
		t.Fatalf("fila de espera = %+v", m)
	}
}

func TestV2C6SinDescifrarCreaFilaDeEspera(t *testing.T) {
	s, en, seen := v2Engine(t)
	v2Lost(en, v2Ana, v2Ana, "m1", v2At(10))
	v2Lost(en, v2Ana, v2Ana, "m1", v2At(10))
	v2Waiting(t, s, v2Ana, "m1")
	c := v2Chat(t, s, v2Ana)
	if c.Unread != 1 || v2Preview(c) != v2WaitingPreview || c.Last.ID != "m1" {
		t.Fatalf("chat = %+v vista previa %q", c, v2Preview(c))
	}
	if countEvents(*seen, "message_upsert") == 0 || v2Live(*seen, "m1") != 0 {
		t.Fatalf("debe publicarse sin avisar: %+v", *seen)
	}
}

func TestV2C6TipoNoDisponibleDesconocidoTambienEspera(t *testing.T) {
	s, en, _ := v2Engine(t)
	en.Handle(unavailable(incomingInfo(v2Ana, v2Ana, "m1", v2At(10)), events.UnavailableTypeUnknown))
	v2Waiting(t, s, v2Ana, "m1")
}

func TestV2C6ElRealSustituyeCuentaYAvisaUnaVez(t *testing.T) {
	for name, chat := range map[string]types.JID{"por número": v2Ana, "por LID": v2AnaLID} {
		t.Run(name, func(t *testing.T) {
			s, en, seen := v2Engine(t)
			v2Lost(en, chat, chat, "m1", v2At(10))
			v2Waiting(t, s, v2Ana, "m1")
			v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("hola"))
			v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("hola"))
			v2Lost(en, v2Ana, v2Ana, "m1", v2At(10))
			m := v2Msg(t, s, v2Ana, "m1")
			c := v2Chat(t, s, v2Ana)
			if m.Kind != "text" || v2Body(m) != "hola" || c.Unread != 1 || v2Preview(c) != "hola" || c.Last.Kind != "text" {
				t.Fatalf("mensaje = %+v chat = %+v", m, c)
			}
			if n := v2Live(*seen, "m1"); n != 1 {
				t.Fatalf("avisos = %d", n)
			}
		})
	}
}

func TestV2C6NoContenidoHaceDesaparecerLaEspera(t *testing.T) {
	cases := map[string]*waE2E.Message{
		"reacción": {ReactionMessage: &waE2E.ReactionMessage{Key: v2Key("previo"), Text: proto.String("👍")}},
		"edición":  v2Edit("previo", "corregido", v2At(20)),
	}
	for name, content := range cases {
		t.Run(name, func(t *testing.T) {
			s, en, seen := v2Engine(t)
			v2In(en, v2Ana, v2Ana, "previo", v2At(5), v2Text("previo"))
			v2Lost(en, v2Ana, v2Ana, "m1", v2At(10))
			v2Waiting(t, s, v2Ana, "m1")
			v2In(en, v2Ana, v2Ana, "m1", v2At(10), content)
			v2Absent(t, s, v2Ana, "m1")
			c := v2Chat(t, s, v2Ana)
			if c.Unread != 1 || v2Preview(c) == v2WaitingPreview {
				t.Fatalf("chat = %+v vista previa %q", c, v2Preview(c))
			}
			removed := false
			for _, ev := range *seen {
				removed = removed || ev.name == "message_deleted" && ev.data["id"] == "m1" && ev.data["removed"] == true
			}
			if !removed {
				t.Fatalf("falta message_deleted removed: %+v", *seen)
			}
		})
	}
}

func TestV2C6NoCreanFila(t *testing.T) {
	s, en, seen := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "guardado", v2At(5), v2Text("guardado"))
	if err := en.RemoveForMe(v2Ana, "borrado"); err != nil {
		t.Fatal(err)
	}
	before := len(*seen)
	hidden := incomingInfo(v2Ana, v2Ana, "oculto", v2At(10))
	en.Handle(&events.UndecryptableMessage{Info: hidden, DecryptFailMode: events.DecryptFailHide})
	en.Handle(unavailable(incomingInfo(v2Ana, v2Ana, "drop", v2At(11)), events.UnavailableTypeSenderDrop))
	v2Lost(en, types.StatusBroadcastJID, v2Ana, "estado", v2At(12))
	v2Lost(en, v2NoticeC, v2NoticeC, "canal", v2At(13))
	v2Lost(en, v2Ana, v2Ana, "guardado", v2At(5))
	v2Lost(en, v2Ana, v2Ana, "borrado", v2At(14))
	if len(*seen) != before {
		t.Fatalf("no debía emitirse nada: %+v", (*seen)[before:])
	}
	for _, id := range []string{"oculto", "drop", "borrado"} {
		v2Absent(t, s, v2Ana, id)
	}
	v2Absent(t, s, v2NoticeC, "canal")
	if m := v2Msg(t, s, v2Ana, "guardado"); m.Kind != "text" || v2Chat(t, s, v2Ana).Unread != 1 {
		t.Fatalf("guardado = %+v", m)
	}
	// Control: un fallo normal en el mismo chat sí deja la espera.
	v2Lost(en, v2Ana, v2Ana, "normal", v2At(20))
	v2Waiting(t, s, v2Ana, "normal")
}

func TestV2C6VerUnaVezSigueIgual(t *testing.T) {
	s, en, seen := v2Engine(t)
	en.Handle(unavailable(incomingInfo(v2Ana, v2Ana, "v1", v2At(10)), events.UnavailableTypeViewOnce))
	m := v2Msg(t, s, v2Ana, "v1")
	if m.Kind != "unsupported" || !m.ViewOnce || v2Live(*seen, "v1") != 1 || v2Chat(t, s, v2Ana).Unread != 1 {
		t.Fatalf("marcador = %+v", m)
	}
}
