package sync

import (
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func v2GroupInfo(actor types.JID, change func(*events.GroupInfo)) *events.GroupInfo {
	v := &events.GroupInfo{JID: v2Group, Sender: &actor, Timestamp: time.Unix(v2At(50), 0)}
	change(v)
	return v
}

// v2Grouped crea un grupo ya conocido con un entrante sin leer.
func v2Grouped(t *testing.T) (*store.Store, *Engine, *[]capturedEvent) {
	t.Helper()
	s, en, seen := v2Engine(t)
	v2In(en, v2Group, v2Ana, "m1", v2At(10), v2Text("hola grupo"))
	return s, en, seen
}

func v2System(t *testing.T, s *store.Store) []store.Message {
	t.Helper()
	page, err := s.ListMessages(v2Group.String(), 50, nil)
	if err != nil {
		t.Fatal(err)
	}
	var out []store.Message
	for _, m := range page.Messages {
		if m.Kind == "system" {
			out = append(out, m)
		}
	}
	return out
}

func v2Changes() map[string]func(*events.GroupInfo) {
	luis := []types.JID{v2Luis}
	return map[string]func(*events.GroupInfo){
		"nombre":               func(v *events.GroupInfo) { v.Name = &types.GroupName{Name: "Equipo inventado"} },
		"descripción":          func(v *events.GroupInfo) { v.Topic = &types.GroupTopic{Topic: "Descripción inventada"} },
		"solo admins editan":   func(v *events.GroupInfo) { v.Locked = &types.GroupLocked{IsLocked: true} },
		"solo admins escriben": func(v *events.GroupInfo) { v.Announce = &types.GroupAnnounce{IsAnnounce: true} },
		"temporales": func(v *events.GroupInfo) {
			v.Ephemeral = &types.GroupEphemeral{IsEphemeral: true, DisappearingTimer: 86400}
		},
		"añadido":     func(v *events.GroupInfo) { v.Join = luis },
		"lo quitaron": func(v *events.GroupInfo) { v.Leave = luis },
		"ascenso":     func(v *events.GroupInfo) { v.Promote = luis },
		"descenso":    func(v *events.GroupInfo) { v.Demote = luis },
	}
}

func TestV2C9CadaCambioDejaUnaFilaSystem(t *testing.T) {
	for name, change := range v2Changes() {
		t.Run(name, func(t *testing.T) {
			s, en, seen := v2Grouped(t)
			before := v2Chat(t, s, v2Group)
			event := v2GroupInfo(v2Ana, change)
			en.Handle(event)
			en.Handle(event)
			rows := v2System(t, s)
			if len(rows) != 1 {
				t.Fatalf("filas system = %+v", rows)
			}
			row := rows[0]
			if !strings.HasPrefix(row.ID, "sys-") || v2Body(row) == "" || row.Timestamp != v2At(50) {
				t.Fatalf("fila = %+v texto %q", row, v2Body(row))
			}
			after := v2Chat(t, s, v2Group)
			if after.Unread != before.Unread || v2Preview(after) != v2Preview(before) || after.Last.ID != before.Last.ID || after.Last.Timestamp != before.Last.Timestamp {
				t.Fatalf("el aviso cambió la fila del chat: %+v", after)
			}
			if v2Live(*seen, row.ID) != 0 {
				t.Fatal("un aviso de grupo no suena")
			}
			published := false
			for _, ev := range *seen {
				m, ok := ev.data["message"].(store.Message)
				published = published || ev.name == "message_upsert" && ok && m.ID == row.ID
			}
			if !published {
				t.Fatalf("falta message_upsert: %+v", *seen)
			}
		})
	}
}

// v2Sentence devuelve la frase del único aviso que genera un cambio.
func v2Sentence(t *testing.T, actor types.JID, change func(*events.GroupInfo)) string {
	t.Helper()
	s, en, _ := v2Grouped(t)
	en.Handle(v2GroupInfo(actor, change))
	rows := v2System(t, s)
	if len(rows) != 1 {
		t.Fatalf("filas system = %+v", rows)
	}
	return v2Body(rows[0])
}

func TestV2C9FrasesDeEntradasYSalidas(t *testing.T) {
	join := func(v *events.GroupInfo) { v.Join = []types.JID{v2Luis} }
	leave := func(v *events.GroupInfo) { v.Leave = []types.JID{v2Luis} }
	added := v2Sentence(t, v2Ana, join)
	if !strings.Contains(added, "Ana") || !strings.Contains(added, "Luis") || !strings.Contains(added, "añadió") {
		t.Fatalf("añadido = %q", added)
	}
	alone := v2Sentence(t, v2Luis, join)
	linked := v2Sentence(t, v2Luis, func(v *events.GroupInfo) { join(v); v.JoinReason = "invite" })
	left := v2Sentence(t, v2Luis, leave)
	removed := v2Sentence(t, v2Ana, leave)
	if !strings.Contains(alone, "Luis") || !strings.Contains(linked, "enlace") || alone == added || linked == alone {
		t.Fatalf("entradas = %q / %q / %q", alone, linked, added)
	}
	if !strings.Contains(left, "Luis") || !strings.Contains(removed, "Ana") || left == removed {
		t.Fatalf("salidas = %q / %q", left, removed)
	}
}

func TestV2C9CuentaPropiaEsTu(t *testing.T) {
	byMe := v2Sentence(t, v2Me, func(v *events.GroupInfo) { v.Join = []types.JID{v2Luis} })
	toMe := v2Sentence(t, v2Ana, func(v *events.GroupInfo) { v.Promote = []types.JID{v2Me} })
	for _, got := range []string{byMe, toMe} {
		if strings.Contains(got, "Cuentapropia") {
			t.Fatalf("frase = %q", got)
		}
	}
	if !strings.Contains(byMe, "Añadiste a") || !strings.Contains(byMe, "Luis") || strings.Contains(byMe, "Tú") {
		t.Fatalf("frase con la cuenta propia como autora = %q", byMe)
	}
	if !strings.Contains(toMe, "Ana te nombró administrador") || strings.Contains(toMe, "Tú") {
		t.Fatalf("frase con la cuenta propia como destinataria = %q", toMe)
	}
}

func TestV2C9VariosCambiosEnUnEventoSonVariasFilas(t *testing.T) {
	s, en, _ := v2Grouped(t)
	event := v2GroupInfo(v2Ana, func(v *events.GroupInfo) {
		v.Name = &types.GroupName{Name: "Equipo inventado"}
		v.Locked = &types.GroupLocked{IsLocked: true}
	})
	en.Handle(event)
	en.Handle(event)
	if rows := v2System(t, s); len(rows) != 2 || rows[0].ID == rows[1].ID {
		t.Fatalf("filas = %+v", rows)
	}
}

func TestV2C9JoinedGroup(t *testing.T) {
	s, en, _ := v2Grouped(t)
	actor := v2Ana
	joined := &events.JoinedGroup{Sender: &actor, GroupInfo: types.GroupInfo{JID: v2Group, GroupName: types.GroupName{Name: "Equipo inventado"}}}
	en.Handle(joined)
	en.Handle(joined)
	if rows := v2System(t, s); len(rows) != 1 {
		t.Fatalf("filas system = %+v", rows)
	}
	if got := v2Chat(t, s, v2Group).Unread; got != 1 {
		t.Fatalf("unread = %d", got)
	}
}

func TestV2C9SinChatGuardadoNoSeCreaUno(t *testing.T) {
	s, en, _ := v2Engine(t)
	for name, change := range v2Changes() {
		if name == "nombre" {
			continue // El cambio de nombre ya creaba la fila del grupo antes de esta versión.
		}
		en.Handle(v2GroupInfo(v2Ana, change))
	}
	if c, err := s.Get(v2Group.String()); err == nil {
		t.Fatalf("se creó un chat solo por un aviso: %+v", c)
	}
	if rows := v2System(t, s); len(rows) != 0 {
		t.Fatalf("filas sueltas = %+v", rows)
	}
}

func TestV2C9NoSePuedeReaccionar(t *testing.T) {
	s, en, _ := v2Grouped(t)
	en.Handle(v2GroupInfo(v2Ana, v2Changes()["ascenso"]))
	rows := v2System(t, s)
	if len(rows) != 1 {
		t.Fatalf("filas system = %+v", rows)
	}
	v2In(en, v2Group, v2Luis, "r1", v2At(60), &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: v2Key(rows[0].ID), Text: proto.String("👍")}})
	if got := v2Msg(t, s, v2Group, rows[0].ID); len(got.Reactions) != 0 {
		t.Fatalf("reaccionó a un aviso: %+v", got.Reactions)
	}
}
