package store

import (
	"testing"
)

func TestUnsupportedPreviewUsesPlainPhrase(t *testing.T) {
	if UnsupportedPreview != "Ábrelo en tu teléfono para verlo" {
		t.Fatalf("UnsupportedPreview = %q", UnsupportedPreview)
	}
	if got := PreviewMessage(Message{Kind: "unsupported"}); got != UnsupportedPreview {
		t.Fatalf("PreviewMessage(unsupported) = %q", got)
	}
}

func TestLegacyUnsupportedPreviewShowsNewPhraseWithoutMigrating(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	jid := "123@s.whatsapp.net"
	legacy := "Mensaje no compatible"
	if _, err = s.Update(jid, func(c *Chat) {
		c.Name = "Ana"
		c.Last = &Last{Preview: legacy, Kind: "unsupported", Timestamp: 5, ID: "m1"}
	}); err != nil {
		t.Fatal(err)
	}
	rawPreview := func() string {
		t.Helper()
		var raw string
		if err = s.db.QueryRow(`SELECT json_extract(data,'$.last.preview') FROM chats WHERE jid=?`, jid).Scan(&raw); err != nil {
			t.Fatal(err)
		}
		return raw
	}
	if rawPreview() != legacy {
		t.Fatalf("la prueba debía partir del texto antiguo, hay %q", rawPreview())
	}
	chat, err := s.Get(jid)
	if err != nil || chat.Last == nil || chat.Last.Preview != UnsupportedPreview {
		t.Fatalf("Get = %+v, %v", chat.Last, err)
	}
	page, err := s.List(Query{Filter: "all", Limit: 10})
	if err != nil || len(page.Chats) != 1 || page.Chats[0].Last == nil || page.Chats[0].Last.Preview != UnsupportedPreview {
		t.Fatalf("List = %+v, %v", page.Chats, err)
	}
	if rawPreview() != legacy {
		t.Fatalf("la base se migró al leer: %q", rawPreview())
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat, err = s.Get(jid)
	if err != nil || chat.Last == nil || chat.Last.Preview != UnsupportedPreview {
		t.Fatalf("tras reabrir = %+v, %v", chat.Last, err)
	}
	if rawPreview() != legacy {
		t.Fatalf("se migró la vista previa antigua al arrancar: %q", rawPreview())
	}
}
