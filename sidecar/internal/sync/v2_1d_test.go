package sync

import (
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func TestFix1DVaciadoUsaUltimoMensajeDelRango(t *testing.T) {
	s, en, seen := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "viejo", v2At(50), v2Text("viejo"))
	en.Handle(&events.ClearChat{
		JID: v2Ana, Timestamp: time.Unix(v2At(100), 0),
		Action: &waSyncAction.ClearChatAction{MessageRange: &waSyncAction.SyncActionMessageRange{
			LastMessageTimestamp: proto.Int64(v2At(90)),
		}},
	})
	v2Absent(t, s, v2Ana, "viejo")
	before := int64(0)
	for _, ev := range *seen {
		if ev.name == "chat_cleared" {
			if got, ok := ev.data["before"].(int64); ok {
				before = got
			}
		}
	}
	if before != v2At(90) {
		t.Fatalf("chat_cleared before = %d, se esperaba %d", before, v2At(90))
	}
	// El mensaje del mismo segundo que el evento pero posterior al último borrado se conserva.
	v2In(en, v2Ana, v2Ana, "mismo", v2At(100), v2Text("mismo segundo"))
	if m := v2Msg(t, s, v2Ana, "mismo"); v2Body(m) != "mismo segundo" {
		t.Fatalf("mensaje = %+v", m)
	}
	if c := v2Chat(t, s, v2Ana); c.Unread != 1 || v2Preview(c) != "mismo segundo" {
		t.Fatalf("chat = %+v vista previa %q", c, v2Preview(c))
	}
}

func TestFix1DVaciadoRangoInvalidoUsaHoraDelEvento(t *testing.T) {
	for name, last := range map[string]int64{"cero": 0, "futuro": v2At(150)} {
		t.Run(name, func(t *testing.T) {
			s, en, _ := v2Engine(t)
			v2In(en, v2Ana, v2Ana, "viejo", v2At(50), v2Text("viejo"))
			en.Handle(&events.ClearChat{
				JID: v2Ana, Timestamp: time.Unix(v2At(100), 0),
				Action: &waSyncAction.ClearChatAction{MessageRange: &waSyncAction.SyncActionMessageRange{
					LastMessageTimestamp: proto.Int64(last),
				}},
			})
			v2Absent(t, s, v2Ana, "viejo")
			v2In(en, v2Ana, v2Ana, "mismo", v2At(100), v2Text("mismo segundo"))
			v2Absent(t, s, v2Ana, "mismo")
		})
	}
}

func ownWaiting(en *Engine, chat types.JID, id string, at int64) {
	info := incomingInfo(chat, v2Me, id, at)
	info.IsFromMe = true
	en.Handle(&events.UndecryptableMessage{Info: info})
}

func TestFix1DPropioQueSustituyeEsperaPoneACero(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("hola"))
	v2Unread(t, s, v2Ana, 1)
	ownWaiting(en, v2Ana, "w1", v2At(20))
	v2Waiting(t, s, v2Ana, "w1")
	v2Unread(t, s, v2Ana, 1)
	v2Own(en, v2Ana, "w1", v2At(20), v2Text("respuesta"))
	if m := v2Msg(t, s, v2Ana, "w1"); m.Kind != "text" || v2Body(m) != "respuesta" {
		t.Fatalf("mensaje = %+v", m)
	}
	v2Unread(t, s, v2Ana, 0)
}

func TestFix1DHistoriaRealDeEsperaApuntadaCuenta(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2Lost(en, v2Ana, v2Ana, "m1", v2At(10))
	if err := s.RecordPendingReceipts(v2Ana.String(), []string{"m1"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Update(v2Ana.String(), func(c *store.Chat) { c.Unread = 0 }); err != nil {
		t.Fatal(err)
	}
	en.Handle(v2History(v2Ana, v2Web("m1", v2At(10), v2Text("real"))))
	if m := v2Msg(t, s, v2Ana, "m1"); m.Kind != "text" || v2Body(m) != "real" {
		t.Fatalf("mensaje = %+v", m)
	}
	v2Unread(t, s, v2Ana, 1)
	if ids, _ := s.PendingReceipts(v2Ana.String()); len(ids) != 1 || ids[0] != "m1" {
		t.Fatalf("recibo pendiente = %v", ids)
	}
}

func TestFix1DVerUnaVezPropioPoneACero(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("hola"))
	v2Unread(t, s, v2Ana, 1)
	info := incomingInfo(v2Ana, v2Me, "v1", v2At(20))
	info.IsFromMe = true
	en.Handle(unavailable(info, events.UnavailableTypeViewOnce))
	if m := v2Msg(t, s, v2Ana, "v1"); m.Kind != "unsupported" || !m.ViewOnce {
		t.Fatalf("marcador = %+v", m)
	}
	v2Unread(t, s, v2Ana, 0)
}

func TestFix1DAvisosSegundaPersona(t *testing.T) {
	join := func(target types.JID) func(*events.GroupInfo) {
		return func(v *events.GroupInfo) { v.Join = []types.JID{target} }
	}
	leave := func(target types.JID) func(*events.GroupInfo) {
		return func(v *events.GroupInfo) { v.Leave = []types.JID{target} }
	}
	demote := func(target types.JID) func(*events.GroupInfo) {
		return func(v *events.GroupInfo) { v.Demote = []types.JID{target} }
	}
	promote := func(target types.JID) func(*events.GroupInfo) {
		return func(v *events.GroupInfo) { v.Promote = []types.JID{target} }
	}
	cases := []struct {
		name   string
		actor  types.JID
		change func(*events.GroupInfo)
		want   string
	}{
		{"cambiar nombre", v2Me, func(v *events.GroupInfo) { v.Name = &types.GroupName{Name: "Equipo inventado"} }, "Cambiaste el nombre del grupo a Equipo inventado"},
		{"cambiar descripción", v2Me, func(v *events.GroupInfo) { v.Topic = &types.GroupTopic{Topic: "Descripción inventada"} }, "Cambiaste la descripción del grupo"},
		{"ajustes bloqueo", v2Me, func(v *events.GroupInfo) { v.Locked = &types.GroupLocked{IsLocked: true} }, "Cambiaste los ajustes: solo los administradores pueden editar la información"},
		{"ajustes anuncios", v2Me, func(v *events.GroupInfo) { v.Announce = &types.GroupAnnounce{IsAnnounce: true} }, "Cambiaste los ajustes: solo los administradores pueden enviar mensajes"},
		{"temporales activar", v2Me, func(v *events.GroupInfo) {
			v.Ephemeral = &types.GroupEphemeral{IsEphemeral: true, DisappearingTimer: 86400}
		}, "Activaste los mensajes temporales"},
		{"temporales desactivar", v2Me, func(v *events.GroupInfo) { v.Ephemeral = &types.GroupEphemeral{} }, "Desactivaste los mensajes temporales"},
		{"añadir ajeno", v2Me, join(v2Luis), "Añadiste a Luis"},
		{"añadido por otro", v2Ana, join(v2Me), "Ana te añadió"},
		{"añadirse a sí mismo", v2Me, join(v2Me), "Te uniste al grupo"},
		{"unirse enlace", v2Luis, func(v *events.GroupInfo) {
			v.Join = []types.JID{v2Me}
			v.JoinReason = "invite"
		}, "Te uniste al grupo mediante un enlace"},
		{"salir propio", v2Me, leave(v2Me), "Saliste del grupo"},
		{"eliminar ajeno", v2Me, leave(v2Luis), "Eliminaste a Luis del grupo"},
		{"eliminado por otro", v2Ana, leave(v2Me), "Ana te eliminó del grupo"},
		{"ascender ajeno", v2Me, promote(v2Luis), "Nombraste administrador a Luis"},
		{"ascendido por otro", v2Ana, promote(v2Me), "Ana te nombró administrador"},
		{"descender ajeno", v2Me, demote(v2Luis), "Quitaste el cargo de administrador a Luis"},
		{"descendido por otro", v2Ana, demote(v2Me), "Ya no eres administrador"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := v2Sentence(t, tc.actor, tc.change)
			if got != tc.want {
				t.Fatalf("frase = %q, se esperaba %q", got, tc.want)
			}
			if strings.Contains(got, "Tú") || strings.Contains(got, "a Tú") || strings.Contains(got, "Cuentapropia") {
				t.Fatalf("frase con pronombre incorrecto: %q", got)
			}
		})
	}
	t.Run("joined propio", func(t *testing.T) {
		s, en, _ := v2Grouped(t)
		actor := v2Me
		en.Handle(&events.JoinedGroup{Sender: &actor, GroupInfo: types.GroupInfo{JID: v2Group}})
		rows := v2System(t, s)
		if len(rows) != 1 || v2Body(rows[0]) != "Te uniste al grupo" {
			t.Fatalf("filas = %+v", rows)
		}
	})
	t.Run("joined por otro", func(t *testing.T) {
		s, en, _ := v2Grouped(t)
		actor := v2Ana
		en.Handle(&events.JoinedGroup{Sender: &actor, GroupInfo: types.GroupInfo{JID: v2Group}})
		rows := v2System(t, s)
		if len(rows) != 1 || v2Body(rows[0]) != "Ana te añadió al grupo" {
			t.Fatalf("filas = %+v", rows)
		}
	})
}

func TestFix1DAvisosPorIdiomaSinTuEnAccionesAjenas(t *testing.T) {
	for _, change := range v2Changes() {
		got := v2Sentence(t, v2Ana, change)
		if strings.Contains(got, "Tú") {
			t.Fatalf("frase con Tú inesperada: %q", got)
		}
	}
}
