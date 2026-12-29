package sync

import (
	"fmt"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func v2Clear(en *Engine, chat types.JID) {
	en.Handle(&events.ClearChat{JID: chat, Timestamp: time.Unix(v2At(100), 0)})
}

// v2Filled deja texto, imagen fijada y, si se pide, un destacado y un posterior.
func v2Filled(t *testing.T, starred, later bool) (*store.Store, *Engine, *[]capturedEvent) {
	t.Helper()
	s, en, seen := v2Engine(t)
	v2In(en, v2Ana, v2Ana, "texto", v2At(10), v2Text("antiguo"))
	v2In(en, v2Ana, v2Ana, "foto", v2At(100), &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg")}})
	if _, _, err := s.SetPinned(v2Ana.String(), "foto", 0, time.Now()); err != nil {
		t.Fatal(err)
	}
	if starred {
		v2In(en, v2Ana, v2Ana, "estrella", v2At(20), v2Text("destacado"))
		m := v2Msg(t, s, v2Ana, "estrella")
		m.Starred = true
		if err := s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	if later {
		v2In(en, v2Ana, v2Ana, "despues", v2At(200), v2Text("posterior"))
	}
	return s, en, seen
}

func v2Gone(t *testing.T, s *store.Store) {
	t.Helper()
	v2Absent(t, s, v2Ana, "texto")
	v2Absent(t, s, v2Ana, "foto")
	if _, err := s.Media(v2Ana.String(), "foto"); err == nil {
		t.Fatal("sigue el descriptor multimedia")
	}
	if pinned, err := s.Pinned(v2Ana.String(), time.Now()); err != nil || pinned != nil {
		t.Fatalf("fijado = %+v %v", pinned, err)
	}
}

func TestV2C7VaciarChatBorraYDejaElChatEnLaLista(t *testing.T) {
	s, en, seen := v2Filled(t, false, false)
	removed := map[string]bool{}
	en.Removed = func(chat, id string) { removed[chat+"/"+id] = true }
	v2Clear(en, v2Ana)
	v2Gone(t, s)
	if !removed[v2Ana.String()+"/foto"] {
		t.Fatalf("no se pidió borrar la caché multimedia: %v", removed)
	}
	c := v2Chat(t, s, v2Ana)
	if c.Unread != 0 || v2Preview(c) != "" {
		t.Fatalf("chat = %+v vista previa %q", c, v2Preview(c))
	}
	page, err := s.List(store.Query{Filter: "all", Limit: 10})
	if err != nil || len(page.Chats) != 1 {
		t.Fatalf("lista = %+v %v", page.Chats, err)
	}
	found := false
	for _, ev := range *seen {
		if ev.name == "chat_cleared" {
			found = ev.data["chat_jid"] == v2Ana.String() && fmt.Sprint(ev.data["before"]) == fmt.Sprint(v2At(100))
		}
	}
	if !found {
		t.Fatalf("falta chat_cleared correcto: %+v", *seen)
	}
}

func TestV2C7ConservaLosPosteriores(t *testing.T) {
	s, en, _ := v2Filled(t, false, true)
	v2Clear(en, v2Ana)
	v2Gone(t, s)
	v2Msg(t, s, v2Ana, "despues")
	c := v2Chat(t, s, v2Ana)
	if c.Unread != 1 || v2Preview(c) != "posterior" || c.Last.ID != "despues" {
		t.Fatalf("chat = %+v vista previa %q", c, v2Preview(c))
	}
}

func TestV2C7ConservaLosDestacados(t *testing.T) {
	s, en, _ := v2Filled(t, true, false)
	v2Clear(en, v2Ana)
	v2Gone(t, s)
	if m := v2Msg(t, s, v2Ana, "estrella"); !m.Starred || v2Body(m) != "destacado" {
		t.Fatalf("destacado = %+v", m)
	}
	if got := v2Chat(t, s, v2Ana).Unread; got != 0 {
		t.Fatalf("unread = %d", got)
	}
}

func TestV2C7PorLID(t *testing.T) {
	s, en, _ := v2Filled(t, false, false)
	v2Clear(en, v2AnaLID)
	v2Gone(t, s)
}

func TestV2C7ElHistorialNoLosDevuelve(t *testing.T) {
	dir := t.TempDir()
	s, en, _ := v2Disk(t, dir)
	v2In(en, v2Ana, v2Ana, "texto", v2At(10), v2Text("antiguo"))
	v2Clear(en, v2Ana)
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, en, _ = v2Disk(t, dir)
	defer s.Close()
	block := v2History(v2Ana,
		v2Web("texto", v2At(10), v2Text("antiguo")),
		v2Web("nunca-visto", v2At(15), v2Text("antiguo sin ver")),
		v2Web("nuevo", v2At(200), v2Text("posterior")))
	en.Handle(block)
	v2Absent(t, s, v2Ana, "texto")
	v2Absent(t, s, v2Ana, "nunca-visto")
	v2Msg(t, s, v2Ana, "nuevo")
	if got := v2Preview(v2Chat(t, s, v2Ana)); got != "posterior" {
		t.Fatalf("vista previa = %q", got)
	}
}
