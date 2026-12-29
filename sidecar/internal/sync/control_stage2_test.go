package sync

import (
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func TestStage2LecturaParcialMismoSegundo(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "a", v2At(10), v2Text("uno"))
	v2In(en, v2Ana, v2Ana, "b", v2At(10), v2Text("dos"))
	v2ReadSelf(en, v2Ana, "a")
	v2Unread(t, s, v2Ana, 1)
	v2ReadSelf(en, v2Ana, "b")
	v2Unread(t, s, v2Ana, 0)
}

func TestStage2PendienteSobreEsperaAplicaAlReal(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2Lost(en, v2Ana, v2Ana, "m1", v2At(10))
	v2In(en, v2Ana, v2Ana, "e1", v2At(20), v2Edit("m1", "editado", v2At(20)))
	v2Waiting(t, s, v2Ana, "m1")
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("original"))
	v2Applied(t, s, v2Ana, "m1", "editado", true)
	v2Unread(t, s, v2Ana, 1)
}

func TestStage2BorradoPendienteSobreEsperaNoCuenta(t *testing.T) {
	s, en, seen := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "anterior", v2At(5), v2Text("previo"))
	v2Lost(en, v2Ana, v2Ana, "m1", v2At(10))
	v2In(en, v2Ana, v2Ana, "b1", v2At(20), v2Revoke("m1"))
	v2Waiting(t, s, v2Ana, "m1")
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("secreto"))
	if m := v2Msg(t, s, v2Ana, "m1"); m.Kind != "deleted" || m.Text != nil {
		t.Fatal("no se aplicó el borrado")
	}
	if c := v2Chat(t, s, v2Ana); c.Unread != 1 || v2Preview(c) != "previo" {
		t.Fatal("no se retiró el contador o la vista previa")
	}
	if v2Live(*seen, "m1") != 0 {
		t.Fatal("el original borrado avisó")
	}
}

func TestStage2HistoriaNoRestauraLeidos(t *testing.T) {
	s, en := v2Three(t)
	v2ReadSelf(en, v2Ana, "m3")
	block := v2History(v2Ana, v2Web("m2", v2At(20), v2Text("dos")))
	block.Data.Conversations[0].UnreadCount = uint32Ptr(3)
	en.Handle(block)
	v2Unread(t, s, v2Ana, 0)
}

func uint32Ptr(n uint32) *uint32 { return &n }

func TestStage2EsperaNoReemplazaRealNiAvisoUnaVez(t *testing.T) {
	s, en, seen := v2Engine(t)
	v2Lost(en, v2Ana, v2Ana, "m1", v2At(10))
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), &waE2E.Message{Conversation: strStage2("hola")})
	en.Handle(&events.UndecryptableMessage{Info: incomingInfo(v2Ana, v2Ana, "m1", v2At(10)), IsUnavailable: true})
	if m := v2Msg(t, s, v2Ana, "m1"); m.Kind != "text" || v2Live(*seen, "m1") != 1 {
		t.Fatal("se duplicó la espera o el aviso")
	}
}
func strStage2(s string) *string { return &s }

func TestStage2VaciadoAvanzaLaMarca(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("anterior"))
	en.Handle(&events.ClearChat{JID: v2Ana, Timestamp: time.Unix(v2At(100), 0)})
	v2In(en, v2Ana, v2Ana, "m2", v2At(200), v2Text("nuevo"))
	v2Unread(t, s, v2Ana, 1)
}

func TestStage2HistoriaResuelveEsperaConBorradoPendiente(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "anterior", v2At(5), v2Text("previo"))
	v2Lost(en, v2Ana, v2Ana, "m1", v2At(10))
	v2In(en, v2Ana, v2Ana, "b1", v2At(20), v2Revoke("m1"))
	en.Handle(v2History(v2Ana, v2Web("m1", v2At(10), v2Text("secreto"))))
	if m := v2Msg(t, s, v2Ana, "m1"); m.Kind != "deleted" || m.Text != nil {
		t.Fatal("el borrado pendiente no se aplicó")
	}
	if c := v2Chat(t, s, v2Ana); c.Unread != 1 || v2Preview(c) != "previo" {
		t.Fatal("no se retiró la espera del resumen")
	}
}

func TestStage2PropioInicialMarcaLlegadaTardia(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2Own(en, v2Ana, "propio", v2At(100), v2Text("respuesta"))
	v2In(en, v2Ana, v2Ana, "atrasado", v2At(50), v2Text("previo"))
	v2Unread(t, s, v2Ana, 0)
}

func TestStage2EsperaDeGrupoNoExponeAntesDeVerificar(t *testing.T) {
	s, en, seen := v2Engine(t)
	v2Lost(en, v2Group, v2Ana, "m1", v2At(10))
	verification := make(chan func(bool), 1)
	en.VerifyGroupAdmin = func(_ types.MessageInfo, done func(bool)) { verification <- done }
	v2In(en, v2Group, v2Luis, "b1", v2At(20), v2Revoke("m1"))
	done := <-verification
	finished := make(chan struct{})
	go func() { v2In(en, v2Group, v2Ana, "m1", v2At(10), v2Text("secreto")); close(finished) }()
	select {
	case <-finished:
		t.Fatal("se mostró antes de verificar")
	case <-time.After(30 * time.Millisecond):
	}
	v2Waiting(t, s, v2Group, "m1")
	done(true)
	select {
	case <-finished:
	case <-time.After(2 * time.Second):
		t.Fatal("no terminó el procesamiento")
	}
	if m := v2Msg(t, s, v2Group, "m1"); m.Kind != "deleted" || m.Text != nil {
		t.Fatal("no se aplicó el borrado")
	}
	if v2Live(*seen, "m1") != 0 {
		t.Fatal("el contenido borrado avisó")
	}
}

func TestStage2AvisoNoSustituyeVistaPreviaAlBorrar(t *testing.T) {
	s, en, _ := v2Grouped(t)
	en.Handle(v2GroupInfo(v2Ana, v2Changes()["ascenso"]))
	if err := en.RemoveForMe(v2Group, "m1"); err != nil {
		t.Fatal(err)
	}
	c := v2Chat(t, s, v2Group)
	if c.Last != nil && c.Last.Kind == "system" {
		t.Fatal("el aviso pasó a ser la vista previa")
	}
}

func TestStage2TeAnadioUsaHoraActualYIdEstable(t *testing.T) {
	s, en, _ := v2Grouped(t)
	en.Now = func() time.Time { return time.Unix(v2At(500), 0) }
	actor := v2Ana
	joined := func(version string) *events.JoinedGroup {
		return &events.JoinedGroup{Sender: &actor, GroupInfo: types.GroupInfo{
			JID: v2Group, GroupCreated: time.Unix(v2At(1), 0), ParticipantVersionID: version,
		}}
	}
	en.Handle(joined("v1"))
	en.Handle(joined("v1"))
	rows := v2System(t, s)
	if len(rows) != 1 {
		t.Fatalf("filas system = %+v", rows)
	}
	if rows[0].Timestamp != v2At(500) {
		t.Fatalf("hora = %d, se esperaba la actual %d", rows[0].Timestamp, v2At(500))
	}
	if !strings.HasPrefix(rows[0].ID, "sys-") || !strings.Contains(v2Body(rows[0]), "te añadió") {
		t.Fatalf("fila = %+v texto %q", rows[0], v2Body(rows[0]))
	}
	firstID := rows[0].ID
	en.Now = func() time.Time { return time.Unix(v2At(700), 0) }
	en.Handle(joined("v2"))
	rows = v2System(t, s)
	if len(rows) != 2 || rows[0].ID == rows[1].ID || rows[0].ID != firstID {
		t.Fatalf("filas tras volver a añadir = %+v", rows)
	}
	longAfter := 0
	for _, row := range rows {
		if row.Timestamp == v2At(700) {
			longAfter++
		}
	}
	if longAfter != 1 {
		t.Fatalf("la segunda entrada no tiene la hora nueva: %+v", rows)
	}
}

func TestStage2PersonaSinNombreUsaNumero(t *testing.T) {
	_, en, _ := v2Engine(t)
	en.Name = func(types.JID) string { return "" }
	number := types.NewJID("51912942303", types.DefaultUserServer)
	if got := en.personLabel(number); got != "+51 912 942 303" {
		t.Fatalf("número = %q", got)
	}
	lid := types.NewJID("70002", types.HiddenUserServer)
	en.ResolvePN = func(j types.JID) types.JID {
		if j.ToNonAD() == lid {
			return number
		}
		return types.EmptyJID
	}
	if got := en.personLabel(lid); got != "+51 912 942 303" {
		t.Fatalf("LID resuelto = %q", got)
	}
	if got := en.personLabel(types.EmptyJID); got != "Una persona" {
		t.Fatalf("vacío = %q", got)
	}
	unknownLID := types.NewJID("70003", types.HiddenUserServer)
	if got := en.personLabel(unknownLID); got != "Una persona" {
		t.Fatalf("LID sin nombre ni número = %q", got)
	}
}

func TestStage2MismoSegundoNoLeeOtroId(t *testing.T) {
	for name, pair := range map[string][2]string{
		"zeta y luego alfa": {"z", "a"},
		"alfa y luego zeta": {"a", "z"},
	} {
		t.Run(name, func(t *testing.T) {
			s, en, _ := v2Engine(t)
			first, second := pair[0], pair[1]
			v2In(en, v2Ana, v2Ana, first, v2At(10), v2Text("uno"))
			v2ReadSelf(en, v2Ana, types.MessageID(first))
			v2Unread(t, s, v2Ana, 0)
			v2In(en, v2Ana, v2Ana, second, v2At(10), v2Text("dos"))
			v2Unread(t, s, v2Ana, 1)
			// Repetir el recibo anterior no lee ni mueve la marca.
			v2ReadSelf(en, v2Ana, types.MessageID(first))
			v2Unread(t, s, v2Ana, 1)
			v2ReadSelf(en, v2Ana, types.MessageID(second))
			v2Unread(t, s, v2Ana, 0)
		})
	}
}

func TestStage2MismoSegundoReciboParcialConAmbosGuardados(t *testing.T) {
	for name, order := range map[string][2]string{
		"guarda zeta y luego alfa": {"z", "a"},
		"guarda alfa y luego zeta": {"a", "z"},
	} {
		t.Run(name, func(t *testing.T) {
			s, en, _ := v2Engine(t)
			for _, id := range order {
				v2In(en, v2Ana, v2Ana, id, v2At(10), v2Text(id))
			}
			v2Unread(t, s, v2Ana, 2)
			v2ReadSelf(en, v2Ana, "z")
			v2Unread(t, s, v2Ana, 1)
			v2ReadSelf(en, v2Ana, "a")
			v2Unread(t, s, v2Ana, 0)
		})
	}
}

func TestStage2MismoSegundoTrasReiniciar(t *testing.T) {
	dir := t.TempDir()
	s, en, _ := v2Disk(t, dir)
	v2In(en, v2Ana, v2Ana, "z", v2At(10), v2Text("zeta"))
	v2ReadSelf(en, v2Ana, "z")
	v2In(en, v2Ana, v2Ana, "a", v2At(10), v2Text("alfa"))
	v2Unread(t, s, v2Ana, 1)
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, en, _ = v2Disk(t, dir)
	defer s.Close()
	v2Unread(t, s, v2Ana, 1)
	v2ReadSelf(en, v2Ana, "z")
	v2Unread(t, s, v2Ana, 1)
	v2ReadSelf(en, v2Ana, "a")
	v2Unread(t, s, v2Ana, 0)
}

func markReadEvent(en *Engine, chat types.JID, read bool, at int64) {
	en.Handle(&events.MarkChatAsRead{
		JID: chat, Timestamp: time.Unix(at, 0),
		Action: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(read)},
	})
}

// v2ThreeWith deja tres entrantes en un chat sin alias LID para aislar la marca.
func v2ThreeWith(t *testing.T, chat types.JID) (*store.Store, *Engine) {
	t.Helper()
	s, en, _ := v2Engine(t)
	for i, id := range []string{"m1", "m2", "m3"} {
		v2In(en, chat, chat, id, v2At(int64(10*(i+1))), v2Text(id))
	}
	v2Unread(t, s, chat, 3)
	return s, en
}

func TestStage2MarcarNoLeidoVuelveACeroConRecibo(t *testing.T) {
	s, en := v2ThreeWith(t, v2Luis)
	v2ReadSelf(en, v2Luis, "m3")
	v2Unread(t, s, v2Luis, 0)
	markReadEvent(en, v2Luis, false, v2At(30))
	v2Unread(t, s, v2Luis, 1)
	v2ReadSelf(en, v2Luis, "m3")
	v2Unread(t, s, v2Luis, 0)
}

func TestStage2MarcarNoLeidoVuelveACeroConMarkChatAsRead(t *testing.T) {
	s, en := v2ThreeWith(t, v2Luis)
	markReadEvent(en, v2Luis, true, v2At(30))
	v2Unread(t, s, v2Luis, 0)
	markReadEvent(en, v2Luis, false, v2At(31))
	v2Unread(t, s, v2Luis, 1)
	markReadEvent(en, v2Luis, true, v2At(30))
	v2Unread(t, s, v2Luis, 0)
}

func TestStage2EliminarParaMiDescuentaYNoVuelveLaEspera(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2Lost(en, v2Ana, v2Ana, "m1", v2At(10))
	v2Waiting(t, s, v2Ana, "m1")
	v2Unread(t, s, v2Ana, 1)
	if err := en.RemoveForMe(v2Ana, "m1"); err != nil {
		t.Fatal(err)
	}
	v2Absent(t, s, v2Ana, "m1")
	v2Unread(t, s, v2Ana, 0)
	v2Lost(en, v2Ana, v2Ana, "m1", v2At(10))
	v2Absent(t, s, v2Ana, "m1")
	v2Unread(t, s, v2Ana, 0)
	v2In(en, v2Ana, v2Ana, "m2", v2At(20), v2Text("dos"))
	v2In(en, v2Ana, v2Ana, "m3", v2At(30), v2Text("tres"))
	v2Unread(t, s, v2Ana, 2)
	if err := en.RemoveForMe(v2Ana, "m2"); err != nil {
		t.Fatal(err)
	}
	v2Unread(t, s, v2Ana, 1)
	if err := en.RemoveForMe(v2Ana, "m3"); err != nil {
		t.Fatal(err)
	}
	v2Unread(t, s, v2Ana, 0)
}
