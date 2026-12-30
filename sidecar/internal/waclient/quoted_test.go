package waclient

import (
	"strings"
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"whatsapp-app/sidecar/internal/store"
)

func strPtr(value string) *string { return &value }

func quotedFixture(kind string) store.Message {
	return store.Message{
		ID:         "msg-1",
		ChatJID:    "chat@s.whatsapp.net",
		SenderJID:  "peer@s.whatsapp.net",
		SenderName: "Sofía",
		Kind:       kind,
	}
}

func TestBuildQuotedContextByKind(t *testing.T) {
	t.Run("imagen con caption", func(t *testing.T) {
		m := quotedFixture("image")
		m.Media = &store.Media{MIME: "image/jpeg", Size: 1200}
		m.Caption = strPtr("  Mira la cala  ")
		ctx, local := buildQuotedContext(m)
		img := ctx.GetQuotedMessage().GetImageMessage()
		if img == nil || img.GetMimetype() != "image/jpeg" || img.GetCaption() != "Mira la cala" {
			t.Fatalf("imagen citada inesperada: %+v", ctx.GetQuotedMessage())
		}
		if ctx.GetStanzaID() != m.ID || ctx.GetParticipant() != m.SenderJID {
			t.Fatalf("referencia inesperada: %+v", ctx)
		}
		if local == nil || local.ID != m.ID || local.SenderName != "Sofía" || local.Preview != "Mira la cala" {
			t.Fatalf("cita local inesperada: %+v", local)
		}
	})

	t.Run("imagen sin caption usa tipo", func(t *testing.T) {
		m := quotedFixture("image")
		m.Media = &store.Media{MIME: "image/png", Size: 1200}
		ctx, local := buildQuotedContext(m)
		img := ctx.GetQuotedMessage().GetImageMessage()
		if img == nil || img.GetCaption() != "" || img.GetMimetype() != "image/png" {
			t.Fatalf("imagen citada inesperada: %+v", ctx.GetQuotedMessage())
		}
		if local.Preview != "📷 Foto" {
			t.Fatalf("preview = %q", local.Preview)
		}
	})

	t.Run("vídeo con caption y duración", func(t *testing.T) {
		m := quotedFixture("video")
		m.Media = &store.Media{MIME: "video/mp4", Duration: 18}
		m.Caption = strPtr("Clip")
		ctx, local := buildQuotedContext(m)
		video := ctx.GetQuotedMessage().GetVideoMessage()
		if video == nil || video.GetMimetype() != "video/mp4" || video.GetCaption() != "Clip" || video.GetSeconds() != 18 {
			t.Fatalf("vídeo citado inesperado: %+v", ctx.GetQuotedMessage())
		}
		if local.Preview != "Clip" {
			t.Fatalf("preview = %q", local.Preview)
		}
	})

	t.Run("audio y voz", func(t *testing.T) {
		audio := quotedFixture("audio")
		audio.Media = &store.Media{MIME: "audio/ogg", Duration: 12}
		ctx, local := buildQuotedContext(audio)
		a := ctx.GetQuotedMessage().GetAudioMessage()
		if a == nil || a.GetMimetype() != "audio/ogg" || a.GetSeconds() != 12 || a.GetPTT() {
			t.Fatalf("audio citado inesperado: %+v", ctx.GetQuotedMessage())
		}
		if local.Preview != "🎵 Audio" {
			t.Fatalf("preview audio = %q", local.Preview)
		}

		voice := quotedFixture("voice")
		voice.Media = &store.Media{MIME: "audio/ogg; codecs=opus", Duration: 7}
		ctx, local = buildQuotedContext(voice)
		v := ctx.GetQuotedMessage().GetAudioMessage()
		if v == nil || !v.GetPTT() || v.GetSeconds() != 7 {
			t.Fatalf("voz citada inesperada: %+v", ctx.GetQuotedMessage())
		}
		if local.Preview != "🎤 Nota de voz" {
			t.Fatalf("preview voz = %q", local.Preview)
		}
	})

	t.Run("documento con nombre y caption", func(t *testing.T) {
		m := quotedFixture("document")
		m.Media = &store.Media{MIME: "application/pdf", FileName: "contrato.pdf"}
		m.Caption = strPtr("Contrato firmado")
		ctx, local := buildQuotedContext(m)
		doc := ctx.GetQuotedMessage().GetDocumentMessage()
		if doc == nil || doc.GetMimetype() != "application/pdf" || doc.GetFileName() != "contrato.pdf" || doc.GetCaption() != "Contrato firmado" {
			t.Fatalf("documento citado inesperado: %+v", ctx.GetQuotedMessage())
		}
		if local.Preview != "Contrato firmado" {
			t.Fatalf("preview = %q", local.Preview)
		}

		m.Caption = nil
		_, local = buildQuotedContext(m)
		if local.Preview != "📄 Documento" {
			t.Fatalf("preview documento = %q", local.Preview)
		}
	})

	t.Run("sticker", func(t *testing.T) {
		m := quotedFixture("sticker")
		m.Media = &store.Media{MIME: "image/webp"}
		ctx, local := buildQuotedContext(m)
		sticker := ctx.GetQuotedMessage().GetStickerMessage()
		if sticker == nil || sticker.GetMimetype() != "image/webp" {
			t.Fatalf("sticker citado inesperado: %+v", ctx.GetQuotedMessage())
		}
		if local.Preview != "Sticker" {
			t.Fatalf("preview = %q", local.Preview)
		}
	})

	t.Run("texto", func(t *testing.T) {
		m := quotedFixture("text")
		m.Text = strPtr("Hola")
		ctx, local := buildQuotedContext(m)
		if ctx.GetQuotedMessage().GetConversation() != "Hola" {
			t.Fatalf("texto citado inesperado: %+v", ctx.GetQuotedMessage())
		}
		if local.Preview != "Hola" {
			t.Fatalf("preview = %q", local.Preview)
		}
	})
}

func TestBuildQuotedContextDegradesWithoutMediaData(t *testing.T) {
	cases := []struct {
		name    string
		kind    string
		media   *store.Media
		caption *string
		preview string
	}{
		{"imagen sin media", "image", nil, nil, "📷 Foto"},
		{"imagen sin mime", "image", &store.Media{}, nil, "📷 Foto"},
		{"imagen sin media con caption", "image", nil, strPtr("Solo texto"), "Solo texto"},
		{"vídeo sin mime", "video", &store.Media{Size: 10}, nil, "📹 Vídeo"},
		{"voz sin media", "voice", nil, nil, "🎤 Nota de voz"},
		{"documento sin nombre", "document", &store.Media{MIME: "application/pdf"}, nil, "📄 Documento"},
		{"sticker sin mime", "sticker", &store.Media{}, nil, "Sticker"},
		{"tipo desconocido", "unsupported", nil, nil, "Ábrelo en tu teléfono para verlo"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			m := quotedFixture(tc.kind)
			m.Media = tc.media
			m.Caption = tc.caption
			ctx, local := buildQuotedContext(m)
			if ctx.GetQuotedMessage().GetConversation() != tc.preview {
				t.Fatalf("conversación = %q, quiero %q", ctx.GetQuotedMessage().GetConversation(), tc.preview)
			}
			if ctx.GetQuotedMessage().GetImageMessage() != nil || ctx.GetQuotedMessage().GetDocumentMessage() != nil {
				t.Fatalf("no debía conservar multimedia: %+v", ctx.GetQuotedMessage())
			}
			if local.Preview != tc.preview {
				t.Fatalf("preview local = %q, quiero %q", local.Preview, tc.preview)
			}
		})
	}
}

func TestQuotedPreviewNeverEmpty(t *testing.T) {
	kinds := []string{"text", "image", "video", "audio", "voice", "document", "sticker", "location", "poll", "deleted", "unsupported", ""}
	for _, kind := range kinds {
		m := quotedFixture(kind)
		if preview := quotedPreviewText(m); strings.TrimSpace(preview) == "" {
			t.Fatalf("preview vacío para %q", kind)
		}
		if kind == "text" {
			_, local := buildQuotedContext(m)
			if strings.TrimSpace(local.Preview) == "" {
				t.Fatal("preview local vacío para texto sin cuerpo")
			}
		}
	}
}

func TestQuotedPreviewTruncatesTo120Runes(t *testing.T) {
	m := quotedFixture("image")
	m.Media = &store.Media{MIME: "image/jpeg"}
	m.Caption = strPtr(strings.Repeat("á", 200))
	_, local := buildQuotedContext(m)
	if len([]rune(local.Preview)) != 120 {
		t.Fatalf("largo preview = %d", len([]rune(local.Preview)))
	}
	ctx, _ := buildQuotedContext(m)
	if got := ctx.GetQuotedMessage().GetImageMessage().GetCaption(); got != strings.Repeat("á", 200) {
		t.Fatalf("caption protobuf alterado: %d", len([]rune(got)))
	}
}

func TestAttachQuotedContext(t *testing.T) {
	ctx := &waE2E.ContextInfo{StanzaID: strPtr("q1")}
	bodies := []struct {
		name string
		body *waE2E.Message
		get  func(*waE2E.Message) *waE2E.ContextInfo
	}{
		{"texto", &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{}}, func(m *waE2E.Message) *waE2E.ContextInfo { return m.GetExtendedTextMessage().GetContextInfo() }},
		{"imagen", &waE2E.Message{ImageMessage: &waE2E.ImageMessage{}}, func(m *waE2E.Message) *waE2E.ContextInfo { return m.GetImageMessage().GetContextInfo() }},
		{"vídeo", &waE2E.Message{VideoMessage: &waE2E.VideoMessage{}}, func(m *waE2E.Message) *waE2E.ContextInfo { return m.GetVideoMessage().GetContextInfo() }},
		{"audio", &waE2E.Message{AudioMessage: &waE2E.AudioMessage{}}, func(m *waE2E.Message) *waE2E.ContextInfo { return m.GetAudioMessage().GetContextInfo() }},
		{"documento", &waE2E.Message{DocumentMessage: &waE2E.DocumentMessage{}}, func(m *waE2E.Message) *waE2E.ContextInfo { return m.GetDocumentMessage().GetContextInfo() }},
		{"sticker", &waE2E.Message{StickerMessage: &waE2E.StickerMessage{}}, func(m *waE2E.Message) *waE2E.ContextInfo { return m.GetStickerMessage().GetContextInfo() }},
	}
	for _, tc := range bodies {
		if !attachQuotedContext(tc.body, ctx) {
			t.Fatalf("%s: no adjuntó", tc.name)
		}
		if got := tc.get(tc.body); got == nil || got.GetStanzaID() != "q1" {
			t.Fatalf("%s: context info = %+v", tc.name, got)
		}
	}
	if attachQuotedContext(&waE2E.Message{}, ctx) || attachQuotedContext(nil, ctx) || attachQuotedContext(&waE2E.Message{}, nil) {
		t.Fatal("cuerpo inválido aceptado")
	}
}

func TestLoadQuotedContextSkipsMissingAndDeleted(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	c := &Client{chats: s}
	if err := s.PutMessage(store.Message{
		ID: "img-1", ChatJID: "chat@s.whatsapp.net", SenderJID: "peer@s.whatsapp.net",
		SenderName: "Sofía", Kind: "image", Caption: strPtr("Foto bonita"),
		Media: &store.Media{MIME: "image/jpeg"}, Reactions: []store.Reaction{},
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutMessage(store.Message{
		ID: "del-1", ChatJID: "chat@s.whatsapp.net", SenderJID: "peer@s.whatsapp.net",
		SenderName: "Sofía", Kind: "deleted", Text: strPtr("Mensaje eliminado"),
		Reactions: []store.Reaction{},
	}); err != nil {
		t.Fatal(err)
	}
	ctx, local := c.loadQuotedContext("chat@s.whatsapp.net", "img-1")
	if ctx.GetQuotedMessage().GetImageMessage() == nil || local.Preview != "Foto bonita" {
		t.Fatalf("cita guardada inesperada: %+v %+v", ctx.GetQuotedMessage(), local)
	}
	for _, id := range []string{"missing-id", "del-1"} {
		ctx, local = c.loadQuotedContext("chat@s.whatsapp.net", id)
		if ctx != nil || local != nil {
			t.Fatalf("%s debía enviar sin cita: %+v %+v", id, ctx, local)
		}
	}
}
