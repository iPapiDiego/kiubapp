package sync

import (
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

// v2Three deja tres entrantes sin leer (m1, m2, m3) en el chat de Ana.
func v2Three(t *testing.T) (*store.Store, *Engine) {
	t.Helper()
	s, en, _ := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("uno"))
	v2In(en, v2Ana, v2Ana, "m2", v2At(20), v2Text("dos"))
	v2In(en, v2Ana, v2Ana, "m3", v2At(30), v2Text("tres"))
	if got := v2Chat(t, s, v2Ana).Unread; got != 3 {
		t.Fatalf("preparación: unread = %d", got)
	}
	return s, en
}

func v2Unread(t *testing.T, s *store.Store, chat types.JID, want int) {
	t.Helper()
	if got := v2Chat(t, s, chat).Unread; got != want {
		t.Fatalf("unread = %d, se esperaba %d", got, want)
	}
}

func TestV2C1RespuestaPropiaPosteriorPoneACero(t *testing.T) {
	for name, at := range map[string]int64{"posterior": 40, "misma hora": 30} {
		t.Run(name, func(t *testing.T) {
			s, en := v2Three(t)
			v2Own(en, v2Ana, "mio", v2At(at), v2Text("respuesta"))
			v2Unread(t, s, v2Ana, 0)
		})
	}
}

func TestV2C1RespuestaPropiaPorLID(t *testing.T) {
	s, en := v2Three(t)
	v2Own(en, v2AnaLID, "mio", v2At(40), v2Text("respuesta"))
	v2Unread(t, s, v2Ana, 0)
}

func TestV2C1RespuestaPropiaMasAntiguaDejaLosPosteriores(t *testing.T) {
	s, en := v2Three(t)
	v2Own(en, v2Ana, "mio", v2At(25), v2Text("respuesta"))
	v2Unread(t, s, v2Ana, 1)
	if got := v2Preview(v2Chat(t, s, v2Ana)); got != "tres" {
		t.Fatalf("vista previa = %q", got)
	}
}

func TestV2C1ReaccionEdicionBorradoYVotoPropiosNoPonenACero(t *testing.T) {
	s, en := v2Three(t)
	en.DecryptVote = func(types.MessageInfo, *waE2E.Message) (*waE2E.PollVoteMessage, error) {
		return &waE2E.PollVoteMessage{}, nil
	}
	v2Own(en, v2Ana, "r", v2At(40), &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: v2Key("m1"), Text: proto.String("👍")}})
	v2Own(en, v2Ana, "e", v2At(41), v2Edit("m1", "no es mío", v2At(41)))
	v2Own(en, v2Ana, "b", v2At(42), v2Revoke("m9"))
	v2Own(en, v2Ana, "v", v2At(43), &waE2E.Message{PollUpdateMessage: &waE2E.PollUpdateMessage{PollCreationMessageKey: v2Key("m1")}})
	v2Unread(t, s, v2Ana, 3)
}

func TestV2C2LecturaParcialYCompleta(t *testing.T) {
	cases := map[string]struct {
		chat types.JID
		ids  []types.MessageID
		want int
	}{
		"dos primeros":     {v2Ana, []types.MessageID{"m1", "m2"}, 1},
		"dos al revés":     {v2Ana, []types.MessageID{"m2", "m1"}, 1},
		"dos por LID":      {v2AnaLID, []types.MessageID{"m1", "m2"}, 1},
		"último solo":      {v2Ana, []types.MessageID{"m3"}, 0},
		"último en medio":  {v2Ana, []types.MessageID{"m1", "m3", "m2"}, 0},
		"último por LID":   {v2AnaLID, []types.MessageID{"m3"}, 0},
		"ids desconocidos": {v2Ana, []types.MessageID{"zz", "yy"}, 3},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			s, en := v2Three(t)
			v2ReadSelf(en, tc.chat, tc.ids...)
			v2Unread(t, s, v2Ana, tc.want)
			v2ReadSelf(en, tc.chat, tc.ids...)
			v2Unread(t, s, v2Ana, tc.want)
		})
	}
}

func TestV2C2ValeAunqueElUltimoDelChatSeaPropio(t *testing.T) {
	s, en := v2Three(t)
	// Envío desde esta app: la fila queda con un mensaje propio y el contador intacto.
	state := "sent"
	if _, err := s.Update(v2Ana.String(), func(c *store.Chat) {
		c.Last = &store.Last{ID: "mio", Preview: "respuesta", FromMe: true, Timestamp: v2At(40), Status: &state}
	}); err != nil {
		t.Fatal(err)
	}
	v2ReadSelf(en, v2Ana, "m1", "m2")
	v2Unread(t, s, v2Ana, 1)
	v2ReadSelf(en, v2Ana, "m3")
	v2Unread(t, s, v2Ana, 0)
}

func TestV2C2UnReciboNuncaSubeElContador(t *testing.T) {
	s, en := v2Three(t)
	v2ReadSelf(en, v2Ana, "m3")
	v2Unread(t, s, v2Ana, 0)
	v2ReadSelf(en, v2Ana, "m1")
	v2Unread(t, s, v2Ana, 0)
}

func TestV2C3AtrasadoCuentaSinCambiarLaVistaPrevia(t *testing.T) {
	s, en, _ := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "nuevo", v2At(100), v2Text("último"))
	v2In(en, v2Ana, v2Ana, "viejo", v2At(50), v2Text("atrasado"))
	c := v2Chat(t, s, v2Ana)
	if c.Unread != 2 || v2Preview(c) != "último" || c.Last.ID != "nuevo" || c.Last.Timestamp != v2At(100) {
		t.Fatalf("chat = %+v last = %+v", c, c.Last)
	}
	v2In(en, v2Ana, v2Ana, "viejo", v2At(50), v2Text("atrasado"))
	v2In(en, v2Ana, v2Ana, "nuevo", v2At(100), v2Text("último"))
	v2Unread(t, s, v2Ana, 2)
}

func TestV2C3ReentregaNoUltimaNoSumaDosVeces(t *testing.T) {
	s, en := v2Three(t)
	v2In(en, v2Ana, v2Ana, "m1", v2At(10), v2Text("uno"))
	v2In(en, v2AnaLID, v2AnaLID, "m2", v2At(20), v2Text("dos"))
	v2Unread(t, s, v2Ana, 3)
}

func TestV2C3AtrasadoYaLeidoNoCuenta(t *testing.T) {
	t.Run("respondido desde otro dispositivo", func(t *testing.T) {
		s, en, _ := v2Engine(t)
		v2In(en, v2Ana, v2Ana, "a", v2At(10), v2Text("hola"))
		v2Own(en, v2Ana, "mio", v2At(100), v2Text("respuesta"))
		v2In(en, v2Ana, v2Ana, "tarde", v2At(50), v2Text("atrasado"))
		v2Unread(t, s, v2Ana, 0)
		v2In(en, v2Ana, v2Ana, "despues", v2At(150), v2Text("nuevo"))
		v2Unread(t, s, v2Ana, 1)
	})
	t.Run("leído en otro dispositivo", func(t *testing.T) {
		s, en, _ := v2Engine(t)
		v2In(en, v2Ana, v2Ana, "a", v2At(100), v2Text("hola"))
		v2ReadSelf(en, v2Ana, "a")
		v2Unread(t, s, v2Ana, 0)
		v2In(en, v2Ana, v2Ana, "tarde", v2At(50), v2Text("atrasado"))
		v2Unread(t, s, v2Ana, 0)
		v2In(en, v2Ana, v2Ana, "despues", v2At(150), v2Text("nuevo"))
		v2Unread(t, s, v2Ana, 1)
	})
}
