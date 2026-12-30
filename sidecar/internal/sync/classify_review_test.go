package sync

import (
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func TestInstantMediaDescriptorIsNormalizedForDownload(t *testing.T) {
	image := &waE2E.ImageMessage{
		DirectPath: proto.String("/v/foto-instantanea"), Mimetype: proto.String("image/jpeg"),
		FileLength: proto.Uint64(123), JPEGThumbnail: []byte("miniatura"), Caption: proto.String("Foto"),
	}
	video := &waE2E.VideoMessage{
		DirectPath: proto.String("/v/video-instantaneo"), Mimetype: proto.String("video/mp4"),
		FileLength: proto.Uint64(456), JPEGThumbnail: []byte("miniatura"), Caption: proto.String("Vídeo"),
	}
	cases := []struct {
		name string
		msg  *waE2E.Message
		kind string
	}{
		{"foto", &waE2E.Message{InstantImageMessage: image}, "image"},
		{"vídeo", &waE2E.Message{InstantVideoMessage: video}, "video"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			check := func(t *testing.T, s *store.Store) {
				m := v2Msg(t, s, v2Ana, "m1")
				if m.Kind != tc.kind || m.Media == nil {
					t.Fatalf("mensaje = %+v", m)
				}
				source, err := s.Media(v2Ana.String(), "m1")
				if err != nil {
					t.Fatalf("fuente guardada ilegible: %v", err)
				}
				if tc.kind == "image" {
					if source.GetImageMessage() == nil || source.GetInstantImageMessage() != nil || !proto.Equal(source.GetImageMessage(), image) {
						t.Fatalf("fuente de foto = %+v", source)
					}
				} else {
					if source.GetVideoMessage() == nil || source.GetInstantVideoMessage() != nil || !proto.Equal(source.GetVideoMessage(), video) {
						t.Fatalf("fuente de vídeo = %+v", source)
					}
				}
			}
			t.Run("vivo", func(t *testing.T) {
				s, en, _ := v2Engine(t)
				v2In(en, v2Ana, v2Ana, "m1", v2At(10), tc.msg)
				check(t, s)
			})
			t.Run("historial", func(t *testing.T) {
				s, en, _ := v2Engine(t)
				en.Handle(v2History(v2Ana, v2Web("m1", v2At(10), tc.msg)))
				check(t, s)
			})
		})
	}
}

func TestCommentRecursionStopsAtWrapperDepth(t *testing.T) {
	shallow := &waE2E.Message{CommentMessage: &waE2E.CommentMessage{Message: &waE2E.Message{
		CommentMessage: &waE2E.CommentMessage{Message: v2Text("fondo")},
	}}}
	if got := classifyMessage(shallow); got.Kind != "text" || strValue(got.Text) != "fondo" {
		t.Fatalf("comentario poco profundo = %+v", got)
	}
	deep := v2Text("fondo")
	for i := 0; i < 100; i++ {
		deep = &waE2E.Message{CommentMessage: &waE2E.CommentMessage{Message: deep}}
	}
	got := classifyMessage(deep)
	if got.Ignored || got.Kind != "text" || strValue(got.Text) != "Comentario" {
		t.Fatalf("comentario profundo = %+v", got)
	}
}
