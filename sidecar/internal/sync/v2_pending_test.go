package sync

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/store"
)

// v2Applied entrega el original y comprueba el texto final y la marca de editado.
func v2Applied(t *testing.T, s *store.Store, chat types.JID, id, text string, edited bool) {
	t.Helper()
	m := v2Msg(t, s, chat, id)
	if v2Body(m) != text || m.Edited != edited {
		t.Fatalf("%s = %q edited=%v, se esperaba %q %v", id, v2Body(m), m.Edited, text, edited)
	}
}

// v2Deleted comprueba que el borrado pendiente ocultó el texto sin avisar ni contar.
func v2Deleted(t *testing.T, s *store.Store, seen []capturedEvent, chat types.JID, id, secret string) {
	t.Helper()
	if m, err := s.GetMessage(chat.String(), id); err == nil && (m.Kind != "deleted" || v2Body(m) != "") {
		t.Fatalf("%s no quedó eliminado: %+v", id, m)
	}
	if n := v2Live(seen, id); n != 0 {
		t.Fatalf("%s avisó %d veces", id, n)
	}
	if c, err := s.Get(chat.String()); err == nil && (c.Unread != 0 || strings.Contains(v2Preview(c), secret)) {
		t.Fatalf("chat = %+v vista previa %q", c, v2Preview(c))
	}
}

func TestV2C4EdicionAntesDelOriginalEnVivo(t *testing.T) {
	s, en, seen := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "e1", v2At(20), v2Edit("m1", "corregido", v2At(20)))
	v2Absent(t, s, v2Ana, "m1")
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("original"))
	v2Applied(t, s, v2Ana, "m1", "corregido", true)
	if c := v2Chat(t, s, v2Ana); c.Unread != 1 || v2Preview(c) != "corregido" {
		t.Fatalf("chat = %+v vista previa %q", c, v2Preview(c))
	}
	for _, ev := range *seen {
		if ev.data["preview"] == "original" {
			t.Fatalf("se publicó el texto antiguo: %+v", ev)
		}
	}
}

func TestV2C4EdicionAntesDelOriginalEnHistorial(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "e1", v2At(20), v2Edit("m1", "corregido", v2At(20)))
	en.Handle(v2History(v2Ana, v2Web("m1", v2At(10), v2Text("original"))))
	v2Applied(t, s, v2Ana, "m1", "corregido", true)
}

func TestV2C4EdicionPorLIDYOriginalPorNumero(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2In(en, v2AnaLID, v2AnaLID, "e1", v2At(20), v2Edit("m1", "corregido", v2At(20)))
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("original"))
	v2Applied(t, s, v2Ana, "m1", "corregido", true)
}

func TestV2C4GanaLaEdicionMasNueva(t *testing.T) {
	for name, order := range map[string][]int64{"en orden": {20, 30}, "al revés": {30, 20}} {
		t.Run(name, func(t *testing.T) {
			s, en, _ := v2Engine(t)
			for _, at := range order {
				v2In(en, v2Ana, v2Ana, fmt.Sprintf("e%d", at), v2At(at), v2Edit("m1", fmt.Sprintf("v%d", at), v2At(at)))
			}
			v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("original"))
			v2Applied(t, s, v2Ana, "m1", "v30", true)
		})
	}
}

func TestV2C4ElBorradoGanaSiempre(t *testing.T) {
	for name, editFirst := range map[string]bool{"edición antes": true, "borrado antes": false} {
		t.Run(name, func(t *testing.T) {
			s, en, seen := v2Engine(t)
			edit := func() { v2In(en, v2Ana, v2Ana, "e1", v2At(30), v2Edit("m1", "secreto editado", v2At(30))) }
			if editFirst {
				edit()
			}
			v2In(en, v2Ana, v2Ana, "b1", v2At(20), v2Revoke("m1"))
			if !editFirst {
				edit()
			}
			v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("secreto"))
			v2Deleted(t, s, *seen, v2Ana, "m1", "secreto")
		})
	}
}

func TestV2C4BorradoAntesDelOriginalEnHistorial(t *testing.T) {
	s, en, seen := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "b1", v2At(20), v2Revoke("m1"))
	en.Handle(v2History(v2Ana, v2Web("m1", v2At(10), v2Text("secreto"))))
	v2Deleted(t, s, *seen, v2Ana, "m1", "secreto")
}

func TestV2C4AutorFalsoNoSeAplica(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2In(en, v2Group, v2Luis, "e1", v2At(20), v2Edit("m1", "falso", v2At(20)))
	v2In(en, v2Group, v2Luis, "b1", v2At(21), v2Revoke("m1"))
	v2In(en, v2Group, v2Ana, "m1", v2At(10), v2Text("original"))
	v2Applied(t, s, v2Group, "m1", "original", false)
	if m := v2Msg(t, s, v2Group, "m1"); m.Kind != "text" {
		t.Fatalf("borrado por quien no era autor: %+v", m)
	}
}

func TestV2C4AutorFalsoNoPisaLaEdicionLegitima(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2In(en, v2Group, v2Ana, "e1", v2At(20), v2Edit("m1", "del autor", v2At(20)))
	v2In(en, v2Group, v2Luis, "e2", v2At(30), v2Edit("m1", "falso", v2At(30)))
	v2In(en, v2Group, v2Ana, "m1", v2At(10), v2Text("original"))
	v2Applied(t, s, v2Group, "m1", "del autor", true)
}

func TestV2C4BorradoDeAdministradorEnGrupo(t *testing.T) {
	s, en, seen := v2Engine(t)
	en.VerifyGroupAdmin = func(info types.MessageInfo, done func(bool)) { done(info.Sender.ToNonAD() == v2Luis) }
	v2In(en, v2Group, v2Luis, "b1", v2At(20), v2Revoke("m1"))
	v2In(en, v2Group, v2Ana, "m1", v2At(10), v2Text("secreto"))
	v2Deleted(t, s, *seen, v2Group, "m1", "secreto")
}

func TestV2C4LoPendienteSobreviveAlReinicio(t *testing.T) {
	dir := t.TempDir()
	s, en, _ := v2Disk(t, dir)
	v2In(en, v2Ana, v2Ana, "e1", v2At(20), v2Edit("m1", "corregido", v2At(20)))
	v2In(en, v2Ana, v2Ana, "b2", v2At(21), v2Revoke("m2"))
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, en, seen := v2Disk(t, dir)
	defer s.Close()
	v2In(en, v2Ana, v2Ana, "m2", v2At(11), v2Text("secreto"))
	v2Deleted(t, s, *seen, v2Ana, "m2", "secreto")
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("original"))
	v2Applied(t, s, v2Ana, "m1", "corregido", true)
}

func TestV2C4CaducaALos30Dias(t *testing.T) {
	s, en, _ := v2Engine(t)
	for _, tc := range []struct {
		id  string
		age time.Duration
	}{{"caducado", 31 * 24 * time.Hour}, {"vigente", 29 * 24 * time.Hour}} {
		then := time.Now().Add(-tc.age)
		en.Now = func() time.Time { return then }
		v2In(en, v2Ana, v2Ana, "e-"+tc.id, then.Unix(), v2Edit(tc.id, "corregido", then.Unix()))
	}
	en.Now = time.Now
	v2In(en, v2Ana, v2Ana, "caducado", v2At(10), v2Text("original"))
	v2In(en, v2Ana, v2Ana, "vigente", v2At(11), v2Text("original"))
	v2Applied(t, s, v2Ana, "caducado", "original", false)
	v2Applied(t, s, v2Ana, "vigente", "corregido", true)
}

func TestV2C4TopeDeMilPendientes(t *testing.T) {
	s, en, _ := v2Engine(t)
	for i := 0; i <= 1000; i++ {
		at := v2At(int64(100 + i))
		v2In(en, v2Ana, v2Ana, fmt.Sprintf("e%d", i), at, v2Edit(fmt.Sprintf("m%d", i), "corregido", at))
	}
	v2In(en, v2Ana, v2Ana, "m0", v2At(10), v2Text("original"))
	v2In(en, v2Ana, v2Ana, "m1000", v2At(11), v2Text("original"))
	v2Applied(t, s, v2Ana, "m1000", "corregido", true)
	v2Applied(t, s, v2Ana, "m0", "original", false)
}

// v2PendingDropped deja pendientes en dos chats, borra los de Ana con drop y
// comprueba que solo desaparecen los que corresponde.
func v2PendingDropped(t *testing.T, drop func(*store.Store, *Engine), keepsOther bool) {
	t.Helper()
	s, en, _ := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "previo", v2At(5), v2Text("previo"))
	v2In(en, v2Ana, v2Ana, "e1", v2At(20), v2Edit("m1", "corregido", v2At(20)))
	v2In(en, v2Luis, v2Luis, "e2", v2At(21), v2Edit("m2", "corregido", v2At(21)))
	drop(s, en)
	// La hora es posterior al vaciado para que el original sí se guarde.
	v2In(en, v2Ana, v2Ana, "m1", v2At(200), v2Text("original"))
	v2In(en, v2Luis, v2Luis, "m2", v2At(201), v2Text("original"))
	v2Applied(t, s, v2Ana, "m1", "original", false)
	if keepsOther {
		v2Applied(t, s, v2Luis, "m2", "corregido", true)
	} else {
		v2Applied(t, s, v2Luis, "m2", "original", false)
	}
}

func TestV2C4SeBorraAlCerrarSesion(t *testing.T) {
	// Control: sin cerrar sesión el pendiente sí se aplica.
	s, en, _ := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "e1", v2At(20), v2Edit("m1", "corregido", v2At(20)))
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("original"))
	v2Applied(t, s, v2Ana, "m1", "corregido", true)
	v2PendingDropped(t, func(s *store.Store, en *Engine) {
		if err := s.Clear(); err != nil {
			t.Fatal(err)
		}
		en.ResetAccount()
	}, false)
}

func TestV2C4SeBorraAlVaciarElChat(t *testing.T) {
	v2PendingDropped(t, func(_ *store.Store, en *Engine) {
		en.Handle(&events.ClearChat{JID: v2Ana, Timestamp: time.Unix(v2At(100), 0)})
	}, true)
}

func TestV2C4SeBorraAlEliminarElChat(t *testing.T) {
	v2PendingDropped(t, func(_ *store.Store, en *Engine) {
		en.Handle(&events.DeleteChat{JID: v2Ana, Timestamp: time.Unix(v2At(100), 0)})
	}, true)
}
