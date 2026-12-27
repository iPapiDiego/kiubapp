package sync

import (
	"bytes"
	"image"
	"image/jpeg"
	"testing"

	"google.golang.org/protobuf/proto"
)

// Las medidas que declara el remitente solo valen si la miniatura las respalda:
// al menos 160 px de ancho y una proporción que difiera menos de un 10 %.
func TestReceivedLinkDimensionsMustMatchTheThumbnail(t *testing.T) {
	thumb := func(width, height int) []byte {
		var b bytes.Buffer
		if err := jpeg.Encode(&b, image.NewRGBA(image.Rect(0, 0, width, height)), nil); err != nil {
			t.Fatal(err)
		}
		return b.Bytes()
	}
	cases := []struct {
		name string
		data []byte
		keep bool
	}{
		{"misma proporción", thumb(320, 168), true},
		{"justo 160 de ancho", thumb(160, 84), true},
		{"difiere un 7 %", thumb(320, 180), true},
		{"difiere un 14 %", thumb(320, 192), false},
		{"cuadrada", thumb(320, 320), false},
		{"159 de ancho", thumb(159, 84), false},
		{"1x1", thumb(1, 1), false},
		{"sin miniatura", nil, false},
		{"miniatura inválida", []byte("no es una imagen"), false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			x := linkMessage("mira https://example.com/a", "https://example.com/a", "Título", c.data).GetExtendedTextMessage()
			x.ThumbnailWidth, x.ThumbnailHeight = proto.Uint32(1200), proto.Uint32(630)
			link := linkPreview(x)
			if link == nil {
				t.Fatal("la tarjeta desapareció")
			}
			width, height := 0, 0
			if c.keep {
				width, height = 1200, 630
			}
			if link.Width != width || link.Height != height {
				t.Fatalf("%dx%d, want %dx%d", link.Width, link.Height, width, height)
			}
		})
	}
}
