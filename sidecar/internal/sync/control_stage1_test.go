package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

func TestStage1HistorialEditadoConservaDescriptor(t *testing.T) {
	for name, inner := range map[string]*waE2E.Message{
		"foto":      {ImageMessage: &waE2E.ImageMessage{URL: proto.String("https://example.invalid/foto"), Mimetype: proto.String("image/jpeg"), MediaKey: []byte("clave-ficticia")}},
		"vídeo":     {VideoMessage: &waE2E.VideoMessage{URL: proto.String("https://example.invalid/video"), Mimetype: proto.String("video/mp4"), MediaKey: []byte("clave-ficticia")}},
		"documento": {DocumentMessage: &waE2E.DocumentMessage{URL: proto.String("https://example.invalid/documento"), Mimetype: proto.String("application/pdf"), MediaKey: []byte("clave-ficticia")}},
	} {
		t.Run(name, func(t *testing.T) {
			s, en, _ := v2Engine(t)
			wrapped := &waE2E.Message{EditedMessage: &waE2E.FutureProofMessage{Message: inner}}
			en.Handle(v2History(v2Ana, v2Web("m1", v2At(20), wrapped)))
			if m := v2Msg(t, s, v2Ana, "m1"); m.Media == nil || !m.Edited {
				t.Fatal("falta la fila multimedia editada")
			}
			descriptor, err := s.Media(v2Ana.String(), "m1")
			if err != nil || !proto.Equal(descriptor, inner) {
				t.Fatalf("falta el descriptor multimedia: %v", err)
			}
		})
	}
}

func TestStage1EdicionCifradaAntesDelOriginalYPrioridad(t *testing.T) {
	s, en, _ := v2Engine(t)
	en.DecryptEdit = func(v *events.Message) (*waE2E.Message, error) {
		if v.Info.ID == "e2" {
			return v2Text("más reciente"), nil
		}
		return v2Text("más antigua"), nil
	}
	v2In(en, v2Ana, v2Ana, "e2", v2At(30), v2Secret("m1", waE2E.SecretEncryptedMessage_MESSAGE_EDIT))
	v2In(en, v2Ana, v2Ana, "e1", v2At(20), v2Secret("m1", waE2E.SecretEncryptedMessage_MESSAGE_EDIT))
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("original"))
	v2Applied(t, s, v2Ana, "m1", "más reciente", true)
	v2In(en, v2Ana, v2Ana, "e0", v2At(15), v2Secret("m1", waE2E.SecretEncryptedMessage_MESSAGE_EDIT))
	v2Applied(t, s, v2Ana, "m1", "más reciente", true)
}

func TestStage1BorradoAdministradorEsperaComprobación(t *testing.T) {
	s, en, _ := v2Engine(t)
	verification := make(chan func(bool), 1)
	en.VerifyGroupAdmin = func(_ types.MessageInfo, done func(bool)) { verification <- done }
	v2In(en, v2Group, v2Luis, "b1", v2At(20), v2Revoke("m1"))
	done := <-verification
	finished := make(chan struct{})
	go func() { v2In(en, v2Group, v2Ana, "m1", v2At(10), v2Text("secreto")); close(finished) }()
	select {
	case <-finished:
		t.Fatal("el original llegó antes de comprobar el permiso")
	case <-time.After(50 * time.Millisecond):
	}
	if _, err := s.GetMessage(v2Group.String(), "m1"); err == nil {
		t.Fatal("se mostró el original durante la comprobación")
	}
	done(true)
	select {
	case <-finished:
	case <-time.After(2 * time.Second):
		t.Fatal("no terminó el procesamiento")
	}
	m, err := s.GetMessage(v2Group.String(), "m1")
	if err != nil || m.Kind != "deleted" || m.Text != nil {
		t.Fatal("el borrado verificado no se aplicó")
	}
}

func TestStage1MiniaturaEditadaPendienteEsLaNueva(t *testing.T) {
	s, en, _ := v2Engine(t)
	const link = "https://example.invalid"
	edit := linkMessage(link, link, "Después", jpegBytes(t))
	v2In(en, v2Ana, v2Ana, "e1", v2At(20), &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(), Key: v2Key("m1"), EditedMessage: edit}})
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("original"))
	m := v2Msg(t, s, v2Ana, "m1")
	if m.Link == nil || m.Link.Title != "Después" {
		t.Fatal("no se aplicó el enlace editado")
	}
	descriptor, err := s.Media(v2Ana.String(), "m1")
	if err != nil || len(descriptor.GetExtendedTextMessage().GetJPEGThumbnail()) == 0 {
		t.Fatal("falta la miniatura de la edición")
	}
}

func TestStage1HistorialBorradoNoCuenta(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "b1", v2At(20), v2Revoke("m1"))
	history := v2History(v2Ana, v2Web("m1", v2At(10), v2Text("secreto")))
	history.Data.Conversations[0].UnreadCount = proto.Uint32(1)
	en.Handle(history)
	m := v2Msg(t, s, v2Ana, "m1")
	if m.Kind != "deleted" || m.Text != nil {
		t.Fatal("el contenido borrado apareció en el historial")
	}
	if c := v2Chat(t, s, v2Ana); c.Unread != 0 {
		t.Fatalf("el borrado contó como no leído: %d", c.Unread)
	}
}

func TestStage1VerificacionTardiaNoRecreaPendienteTrasEliminarChat(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2In(en, v2Group, v2Ana, "m1", v2At(10), v2Text("original"))
	verification := make(chan func(bool), 1)
	en.VerifyGroupAdmin = func(_ types.MessageInfo, done func(bool)) { verification <- done }
	v2In(en, v2Group, v2Luis, "b1", v2At(20), v2Revoke("m1"))
	done := <-verification
	en.Handle(&events.DeleteChat{JID: v2Group})
	done(true)
	v2In(en, v2Group, v2Ana, "m1", v2At(30), v2Text("nuevo"))
	v2Applied(t, s, v2Group, "m1", "nuevo", false)
}

func TestStage1HistorialEditadoConservaMiniatura(t *testing.T) {
	s, en, _ := v2Engine(t)
	const link = "https://example.invalid"
	inner := linkMessage(link, link, "Tarjeta", jpegBytes(t))
	wrapped := &waE2E.Message{EditedMessage: &waE2E.FutureProofMessage{Message: inner}}
	en.Handle(v2History(v2Ana, v2Web("m1", v2At(20), wrapped)))
	m := v2Msg(t, s, v2Ana, "m1")
	if m.Link == nil || !m.Link.HasThumb {
		t.Fatal("falta la tarjeta editada")
	}
	descriptor, err := s.Media(v2Ana.String(), "m1")
	if err != nil || len(descriptor.GetExtendedTextMessage().GetJPEGThumbnail()) == 0 {
		t.Fatal("falta la miniatura del historial editado")
	}
}

func TestStage1VaciadoImpideReaparicionEnVivoYConservaDestacados(t *testing.T) {
	s, en, _ := v2Filled(t, true, false)
	v2Clear(en, v2Ana)
	v2In(en, v2Ana, v2Ana, "viejo", v2At(30), v2Text("no debe volver"))
	v2Absent(t, s, v2Ana, "viejo")
	if m := v2Msg(t, s, v2Ana, "estrella"); !m.Starred {
		t.Fatal("se perdió el destacado")
	}
	v2In(en, v2Ana, v2Ana, "nuevo", v2At(200), v2Text("posterior"))
	if c := v2Chat(t, s, v2Ana); v2Preview(c) != "posterior" || c.Unread != 1 {
		t.Fatal("no se actualizó el mensaje posterior")
	}
}

func TestStage1FusionConservaVaciadoYPendientes(t *testing.T) {
	s, en, _ := v2Engine(t)
	en.ResolvePN = nil
	en.ResolveLID = nil
	v2In(en, v2Ana, v2Ana, "viejo", v2At(10), v2Text("antiguo"))
	v2In(en, v2AnaLID, v2AnaLID, "pre-lid", v2At(11), v2Text("antiguo"))
	v2Clear(en, v2AnaLID)
	v2In(en, v2AnaLID, v2AnaLID, "e1", v2At(120), v2Edit("m1", "corregido", v2At(120)))
	v2Wire(en)
	v2In(en, v2Ana, v2Ana, "m1", v2At(200), v2Text("original"))
	v2Applied(t, s, v2Ana, "m1", "corregido", true)
	v2Absent(t, s, v2Ana, "viejo")
}

func TestStage1VerificacionTardiaNoSobreviveACierreSesion(t *testing.T) {
	s, en, _ := v2Engine(t)
	verification := make(chan func(bool), 1)
	en.VerifyGroupAdmin = func(_ types.MessageInfo, done func(bool)) { verification <- done }
	v2In(en, v2Group, v2Luis, "b1", v2At(20), v2Revoke("m1"))
	done := <-verification
	if err := s.Clear(); err != nil {
		t.Fatal(err)
	}
	en.ResetAccount()
	done(true)
	v2In(en, v2Group, v2Ana, "m1", v2At(10), v2Text("nuevo"))
	v2Applied(t, s, v2Group, "m1", "nuevo", false)
}

func TestStage1VerificacionAnteriorNoBorraRecreado(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2In(en, v2Group, v2Ana, "m1", v2At(10), v2Text("anterior"))
	verification := make(chan func(bool), 1)
	en.VerifyGroupAdmin = func(_ types.MessageInfo, done func(bool)) { verification <- done }
	v2In(en, v2Group, v2Luis, "b1", v2At(20), v2Revoke("m1"))
	done := <-verification
	en.Handle(&events.DeleteChat{JID: v2Group})
	v2In(en, v2Group, v2Ana, "m1", v2At(10), v2Text("nuevo"))
	done(true)
	v2Applied(t, s, v2Group, "m1", "nuevo", false)
}

func TestStage1HistorialNoRestauraVistaPreviaDestacadaDelVaciado(t *testing.T) {
	s, en, _ := v2Filled(t, true, false)
	v2Clear(en, v2Ana)
	web := v2Web("estrella", v2At(20), v2Text("destacado"))
	web.Starred = proto.Bool(true)
	block := v2History(v2Ana, web)
	block.Data.Conversations[0].UnreadCount = proto.Uint32(1)
	en.Handle(block)
	if c := v2Chat(t, s, v2Ana); c.Last != nil || c.Unread != 0 {
		t.Fatal("el historial restauró un mensaje anterior al vaciado")
	}
	if m := v2Msg(t, s, v2Ana, "estrella"); !m.Starred {
		t.Fatal("se perdió el destacado")
	}
}

func TestStage1HistorialEsperaComprobacionDeAdministrador(t *testing.T) {
	s, en, _ := v2Engine(t)
	verification := make(chan func(bool), 1)
	en.VerifyGroupAdmin = func(_ types.MessageInfo, done func(bool)) { verification <- done }
	revoke := v2Web("b1", v2At(20), v2Revoke("m1"))
	revoke.Participant = proto.String(v2Luis.String())
	original := v2Web("m1", v2At(10), v2Text("secreto"))
	original.Participant = proto.String(v2Ana.String())
	completed := make(chan struct{})
	go func() { en.Handle(v2History(v2Group, revoke, original)); close(completed) }()
	var done func(bool)
	select {
	case done = <-verification:
	case <-time.After(2 * time.Second):
		t.Fatal("no se solicitó la comprobación")
	}
	if _, err := s.GetMessage(v2Group.String(), "m1"); err == nil {
		t.Fatal("el historial mostró el original durante la comprobación")
	}
	done(true)
	select {
	case <-completed:
	case <-time.After(2 * time.Second):
		t.Fatal("el historial no terminó")
	}
	m, err := s.GetMessage(v2Group.String(), "m1")
	if err != nil || m.Kind != "deleted" || m.Text != nil {
		t.Fatal("el historial no aplicó el borrado")
	}
}

func TestStage1EdicionCifradaRespetaHoraInterna(t *testing.T) {
	s, en, _ := v2Original(t)
	v2In(en, v2Ana, v2Ana, "e2", v2At(30), v2Edit("m1", "nuevo", v2At(30)))
	en.DecryptEdit = func(*events.Message) (*waE2E.Message, error) { return v2Edit("m1", "antiguo", v2At(20)), nil }
	v2In(en, v2Ana, v2Ana, "e1", v2At(40), v2Secret("m1", waE2E.SecretEncryptedMessage_MESSAGE_EDIT))
	v2Applied(t, s, v2Ana, "m1", "nuevo", true)
}

func TestStage1FusionConservaEstrellaCompartidaConVaciado(t *testing.T) {
	s, en, _ := v2Engine(t)
	en.ResolvePN = nil
	en.ResolveLID = nil
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("mensaje"))
	v2In(en, v2AnaLID, v2AnaLID, "m1", v2At(10), v2Text("mensaje"))
	marked := v2Msg(t, s, v2AnaLID, "m1")
	marked.Starred = true
	if err := s.PutMessage(marked); err != nil {
		t.Fatal(err)
	}
	v2Clear(en, v2AnaLID)
	v2Wire(en)
	en.Canonical(v2Ana)
	if m := v2Msg(t, s, v2Ana, "m1"); !m.Starred {
		t.Fatal("se perdió el destacado al fusionar")
	}
}

func TestStage1FusionConservaVistaPreviaPosteriorAlVaciado(t *testing.T) {
	s, en, _ := v2Engine(t)
	en.ResolvePN = nil
	en.ResolveLID = nil
	v2In(en, v2Ana, v2Ana, "nuevo", v2At(200), v2Text("posterior"))
	v2In(en, v2AnaLID, v2AnaLID, "viejo", v2At(10), v2Text("antiguo"))
	v2Clear(en, v2AnaLID)
	v2Wire(en)
	en.Canonical(v2Ana)
	c := v2Chat(t, s, v2Ana)
	if c.Last == nil || c.Last.ID != "nuevo" || c.Last.Preview != "posterior" {
		t.Fatal("la fusión perdió la vista previa posterior")
	}
}

func TestStage1VaciadoImpideMarcadorDeVisualizacionAntiguo(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "m0", v2At(10), v2Text("anterior"))
	v2Clear(en, v2Ana)
	en.Handle(unavailable(incomingInfo(v2Ana, v2Ana, "v1", v2At(20)), events.UnavailableTypeViewOnce))
	v2Absent(t, s, v2Ana, "v1")
	if c := v2Chat(t, s, v2Ana); c.Unread != 0 || c.Last != nil {
		t.Fatal("el marcador anterior al vaciado reapareció")
	}
}

func TestStage1HistorialCifradoAplicaAntesDelOriginal(t *testing.T) {
	s, en, _ := v2Engine(t)
	en.DecryptEdit = func(*events.Message) (*waE2E.Message, error) { return v2Text("corregido"), nil }
	en.Handle(v2History(v2Ana,
		v2Web("e1", v2At(20), v2Secret("m1", waE2E.SecretEncryptedMessage_MESSAGE_EDIT)),
		v2Web("m1", v2At(10), v2Text("original"))))
	v2Applied(t, s, v2Ana, "m1", "corregido", true)
	v2Absent(t, s, v2Ana, "e1")
}

func TestStage1BloquesSimultaneosNoSeBloqueanDuranteVerificacion(t *testing.T) {
	_, en, _ := v2Engine(t)
	verification := make(chan func(bool), 1)
	en.VerifyGroupAdmin = func(_ types.MessageInfo, done func(bool)) { verification <- done }
	revoke := v2Web("b1", v2At(20), v2Revoke("m1"))
	revoke.Participant = proto.String(v2Luis.String())
	original := v2Web("m1", v2At(10), v2Text("secreto"))
	original.Participant = proto.String(v2Ana.String())
	first, second := make(chan struct{}), make(chan struct{})
	go func() { en.Handle(v2History(v2Group, revoke, original)); close(first) }()
	var done func(bool)
	select {
	case done = <-verification:
	case <-time.After(2 * time.Second):
		t.Fatal("no se solicitó la comprobación")
	}
	go func() { en.Handle(v2History(v2Ana, v2Web("m2", v2At(30), v2Text("otro")))); close(second) }()
	done(true)
	select {
	case <-first:
	case <-time.After(2 * time.Second):
		t.Fatal("el primer bloque quedó bloqueado")
	}
	select {
	case <-second:
	case <-time.After(2 * time.Second):
		t.Fatal("el segundo bloque quedó bloqueado")
	}
}

func TestStage1ReentregaDeEditadoNoCambiaFechaParaVaciado(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("original"))
	v2In(en, v2Ana, v2Ana, "e1", v2At(20), v2Edit("m1", "editado", v2At(20)))
	v2In(en, v2Ana, v2Ana, "m1", v2At(200), v2Text("original"))
	v2Clear(en, v2Ana)
	v2Absent(t, s, v2Ana, "m1")
}

func TestStage1EdicionesOrdenadasPorMilisegundo(t *testing.T) {
	s, en, _ := v2Original(t)
	newer := v2Edit("m1", "más reciente", v2At(20))
	newer.ProtocolMessage.TimestampMS = proto.Int64(v2At(20)*1000 + 900)
	older := v2Edit("m1", "más antiguo", v2At(20))
	older.ProtocolMessage.TimestampMS = proto.Int64(v2At(20)*1000 + 100)
	v2In(en, v2Ana, v2Ana, "e2", v2At(20), newer)
	v2In(en, v2Ana, v2Ana, "e1", v2At(20), older)
	v2Applied(t, s, v2Ana, "m1", "más reciente", true)
}

func TestStage1PendientesOrdenadosPorMilisegundo(t *testing.T) {
	s, en, _ := v2Engine(t)
	newer := v2Edit("m1", "más reciente", v2At(20))
	newer.ProtocolMessage.TimestampMS = proto.Int64(v2At(20)*1000 + 900)
	older := v2Edit("m1", "más antiguo", v2At(20))
	older.ProtocolMessage.TimestampMS = proto.Int64(v2At(20)*1000 + 100)
	v2In(en, v2Ana, v2Ana, "e2", v2At(20), newer)
	v2In(en, v2Ana, v2Ana, "e1", v2At(20), older)
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("original"))
	v2Applied(t, s, v2Ana, "m1", "más reciente", true)
}
