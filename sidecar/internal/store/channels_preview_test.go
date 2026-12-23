package store

import (
	"testing"

	"go.mau.fi/whatsmeow/types"
)

func parseTestJID(t *testing.T, raw string) types.JID {
	t.Helper()
	jid, err := types.ParseJID(raw)
	if err != nil {
		t.Fatal(err)
	}
	return jid
}

func TestFallbackNamesForChannelsAndBroadcasts(t *testing.T) {
	cases := []struct{ raw, want string }{
		{"1234567890@newsletter", "Canal sin nombre"},
		{"status@broadcast", "Estado sin nombre"},
		{"12345@broadcast", "Difusión sin nombre"},
		{"123@g.us", "Grupo sin nombre"},
	}
	for _, tc := range cases {
		if got := FallbackName(parseTestJID(t, tc.raw)); got != tc.want {
			t.Fatalf("FallbackName(%s) = %q, want %q", tc.raw, got, tc.want)
		}
		if tc.raw != "123@g.us" && FallbackName(parseTestJID(t, tc.raw)) == "Contacto sin nombre" {
			t.Fatalf("%s must not fall back to a direct contact label", tc.raw)
		}
	}
	if got := KindForJID(parseTestJID(t, "1234567890@newsletter")); got != "channel" {
		t.Fatalf("newsletter kind = %q", got)
	}
	if got := KindForJID(parseTestJID(t, "12345@broadcast")); got != "broadcast" {
		t.Fatalf("broadcast kind = %q", got)
	}
	if IsRealChat(Chat{Kind: "channel"}) || IsRealChat(Chat{Kind: "broadcast"}) {
		t.Fatal("channels and broadcasts without last message must not be real chats")
	}
	if !IsRealChat(Chat{Kind: "channel", Last: &Last{}}) || !IsRealChat(Chat{Kind: "broadcast", Last: &Last{}}) {
		t.Fatal("channels and broadcasts with last message must be real chats")
	}
	if IsRealChat(Chat{Kind: "status", Last: &Last{}}) {
		t.Fatal("status broadcasts must not be real chats")
	}
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err = s.Update("status@broadcast", func(c *Chat) { c.Last = &Last{Preview: "estado", Timestamp: 1, ID: "s1"} }); err != nil {
		t.Fatal(err)
	}
	page, err := s.List(Query{Filter: "all", Limit: 10})
	if err != nil || len(page.Chats) != 0 {
		t.Fatalf("status broadcast leaked into list: %+v, %v", page.Chats, err)
	}
}

func TestLegacyChannelNameAndKindAreNormalized(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	jid := "123@newsletter"
	c, err := s.Update(jid, func(c *Chat) { c.Name = "Contacto sin nombre" })
	if err != nil || c.Kind != "channel" || c.Name != "Canal sin nombre" {
		t.Fatalf("newsletter update = %+v, %v", c, err)
	}
	if err = s.put(Chat{JID: "456@newsletter", Name: "Contacto sin nombre", Kind: "direct", Last: &Last{Preview: "hola", Timestamp: 1, ID: "m1"}}); err != nil {
		t.Fatal(err)
	}
	page, err := s.List(Query{Filter: "all", Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	for _, chat := range page.Chats {
		if chat.JID == "456@newsletter" && (chat.Kind != "channel" || chat.Name != "Canal sin nombre") {
			t.Fatalf("legacy channel = %+v", chat)
		}
	}
}

func TestStalePreviewRepairUsesStoredMessage(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	text := "hola editado"
	caption := "pie de foto"
	cases := []struct {
		jid     string
		message Message
		want    string
	}{
		{"1@s.whatsapp.net", Message{ID: "m1", Kind: "text", Text: &text}, "hola editado"},
		{"2@s.whatsapp.net", Message{ID: "m2", Kind: "image", Caption: &caption}, "pie de foto"},
		{"3@s.whatsapp.net", Message{ID: "m3", Kind: "image"}, "📷 Foto"},
		{"4@s.whatsapp.net", Message{ID: "m4", Kind: "voice"}, "🎤 Nota de voz"},
		{"5@s.whatsapp.net", Message{ID: "m5", Kind: "unsupported"}, UnsupportedPreview},
		{"6@s.whatsapp.net", Message{ID: "m6", Kind: "deleted"}, "Mensaje eliminado"},
	}
	for _, tc := range cases {
		if _, err = s.Update(tc.jid, func(c *Chat) {
			c.Last = &Last{Preview: StalePreview, Timestamp: 10, ID: tc.message.ID}
		}); err != nil {
			t.Fatal(err)
		}
		tc.message.ChatJID = tc.jid
		if err = s.PutMessage(tc.message); err != nil {
			t.Fatal(err)
		}
	}
	page, err := s.List(Query{Filter: "all", Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for _, chat := range page.Chats {
		if chat.Last != nil {
			got[chat.JID] = chat.Last.Preview
		}
	}
	for _, tc := range cases {
		if got[tc.jid] != tc.want {
			t.Fatalf("preview for %s = %q, want %q", tc.jid, got[tc.jid], tc.want)
		}
	}
}

func TestStalePreviewRepairOnOpenAndGet(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	jid := "51912942303@s.whatsapp.net"
	text := "texto antiguo"
	if _, err = s.Update(jid, func(c *Chat) {
		c.Last = &Last{Preview: StalePreview, Timestamp: 1, ID: "old"}
	}); err != nil {
		t.Fatal(err)
	}
	if err = s.PutMessage(Message{ID: "old", ChatJID: jid, Kind: "text", Text: &text, Timestamp: 1}); err != nil {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	chat, err := s.Get(jid)
	if err != nil || chat.Last == nil || chat.Last.Preview != "texto antiguo" {
		t.Fatalf("preview after reopen = %+v, %v", chat.Last, err)
	}
	// Un texto literal «Mensaje» no debe perderse al recalcular.
	jid2 := "51912942304@s.whatsapp.net"
	literal := StalePreview
	if _, err = s.Update(jid2, func(c *Chat) {
		c.Last = &Last{Preview: StalePreview, Timestamp: 2, ID: "lit"}
	}); err != nil {
		t.Fatal(err)
	}
	if err = s.PutMessage(Message{ID: "lit", ChatJID: jid2, Kind: "text", Text: &literal, Timestamp: 2}); err != nil {
		t.Fatal(err)
	}
	chat, err = s.Get(jid2)
	if err != nil || chat.Last == nil || chat.Last.Preview != StalePreview {
		t.Fatalf("literal preview changed: %+v, %v", chat.Last, err)
	}
}
