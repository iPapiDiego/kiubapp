// RUTA FINAL: sidecar/internal/store/poll_votes_test.go
// Al colocar: copiar sin el sufijo .txt. Contrato en .pipeline/logs/v160-t3g-pruebas.md
package store

import (
	"crypto/sha256"
	"testing"
)

func pollHash(s string) []byte { h := sha256.Sum256([]byte(s)); return h[:] }

func pollStore(t *testing.T) *Store {
	t.Helper()
	s, err := OpenWithKey(t.TempDir(), TestKey())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	m := Message{ID: "P1", ChatJID: "111@s.whatsapp.net", SenderJID: "111@s.whatsapp.net", Kind: "poll", Timestamp: 10,
		Poll: &Poll{Question: "¿Qué?", Options: []PollOption{{Name: "A"}, {Name: "B"}}, Multiple: true}}
	if err := s.PutMessage(m); err != nil {
		t.Fatal(err)
	}
	return s
}

func counts(t *testing.T, s *Store, a, b, voters int) {
	t.Helper()
	m, err := s.GetMessage("111@s.whatsapp.net", "P1")
	if err != nil || m.Poll == nil {
		t.Fatalf("%+v %v", m, err)
	}
	if m.Poll.Options[0].Votes != a || m.Poll.Options[1].Votes != b || m.Poll.Voters != voters {
		t.Fatalf("votos %+v voters=%d, quería %d/%d/%d", m.Poll.Options, m.Poll.Voters, a, b, voters)
	}
}

func TestPollVotesReplaceAndIgnoreStale(t *testing.T) {
	s, chat := pollStore(t), "111@s.whatsapp.net"
	vote := func(who string, ts int64, names ...string) {
		t.Helper()
		hashes := [][]byte{}
		for _, n := range names {
			hashes = append(hashes, pollHash(n))
		}
		if _, err := s.PutPollVote(chat, "P1", who, hashes, ts, who == "me"); err != nil {
			t.Fatal(err)
		}
	}
	vote("222@s.whatsapp.net", 100, "A", "B")
	counts(t, s, 1, 1, 1)
	vote("222@s.whatsapp.net", 200, "B")
	counts(t, s, 0, 1, 1)
	vote("222@s.whatsapp.net", 150, "A") // llega tarde: no manda
	counts(t, s, 0, 1, 1)
	vote("222@s.whatsapp.net", 300)      // retira el voto
	vote("222@s.whatsapp.net", 250, "A") // un voto viejo no lo resucita
	counts(t, s, 0, 0, 0)
	vote("me", 1, "A", "A", "opción inventada")
	counts(t, s, 1, 0, 1)
	m, _ := s.GetMessage(chat, "P1")
	if !m.Poll.Options[0].Mine || m.Poll.Options[1].Mine {
		t.Fatalf("Mine: %+v", m.Poll.Options)
	}
}

func TestPollVotesSurviveMessageRewriteAndAreErased(t *testing.T) {
	s, chat := pollStore(t), "111@s.whatsapp.net"
	if _, err := s.PutPollVote(chat, "P1", "me", [][]byte{pollHash("A")}, 1, true); err != nil {
		t.Fatal(err)
	}
	// Un eco o el historial reescriben la fila sin votos: no se pierden.
	m, _ := s.GetMessage(chat, "P1")
	m.Poll = &Poll{Question: "¿Qué?", Options: []PollOption{{Name: "A"}, {Name: "B"}}, Multiple: true}
	if err := s.PutMessage(m); err != nil {
		t.Fatal(err)
	}
	counts(t, s, 1, 0, 1)
	if _, err := s.PutPollVote(chat, "NOEXISTE", "me", nil, 1, true); err == nil {
		t.Fatal("voto sin encuesta aceptado")
	}
	if err := s.Delete(chat); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := s.db.QueryRow("SELECT COUNT(*) FROM poll_votes").Scan(&n); err != nil || n != 0 {
		t.Fatalf("quedan %d votos %v", n, err)
	}
}
