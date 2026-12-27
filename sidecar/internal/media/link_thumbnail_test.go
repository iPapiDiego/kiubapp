package media_test

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"hash/crc32"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"strings"
	"testing"

	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/protocol"
)

func linkImage(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 960, 640))
	for y := 0; y < 640; y++ {
		for x := 0; x < 960; x++ {
			v := uint8(0)
			if (x+y)%2 == 0 {
				v = 255
			}
			img.SetRGBA(x, y, color.RGBA{R: v, G: v, B: v, A: 255})
		}
	}
	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}
func decodeDataURL(t *testing.T, s *string) []byte {
	t.Helper()
	if s == nil || !strings.HasPrefix(*s, "data:image/jpeg;base64,") {
		t.Fatal("sin JPEG")
	}
	b, e := base64.StdEncoding.DecodeString(strings.TrimPrefix(*s, "data:image/jpeg;base64,"))
	if e != nil {
		t.Fatal(e)
	}
	return b
}
func TestLinkThumbnail480AndPhoto256(t *testing.T) {
	input := linkImage(t)
	link := media.LinkThumbnail(input)
	photo := media.Thumbnail(input)
	linkBytes := decodeDataURL(t, link)
	photoBytes := decodeDataURL(t, photo)
	l, e := jpeg.DecodeConfig(bytes.NewReader(linkBytes))
	if e != nil || l.Width != 480 {
		t.Fatalf("enlace: %+v %v", l, e)
	}
	p, e := jpeg.DecodeConfig(bytes.NewReader(photoBytes))
	if e != nil || p.Width != 256 {
		t.Fatalf("foto: %+v %v", p, e)
	}
	if len(linkBytes) > media.MaxLinkJPEGBytes || len(*link) > 65536 {
		t.Fatal("miniatura excede el límite")
	}
	var out bytes.Buffer
	if e := protocol.NewWriter(&out).Success("id", map[string]any{"preview": map[string]any{"url": strings.Repeat("x", 2048), "title": strings.Repeat("á", 200), "description": strings.Repeat("á", 500), "thumb": *link}}); e != nil || out.Len() > protocol.MaxLine || !strings.Contains(out.String(), `"ok":true`) {
		t.Fatalf("respuesta NDJSON: %d, %v", out.Len(), e)
	}
	decoded, e := jpeg.Decode(bytes.NewReader(linkBytes))
	if e != nil {
		t.Fatal(e)
	}
	r, _, _, _ := decoded.At(100, 100).RGBA()
	if r < 28000 || r > 38000 {
		t.Fatalf("el promedio de área es incorrecto: %d", r)
	}
}
func hugeHeader(w, h uint32) []byte {
	ihdr := []byte("IHDR\x00\x00\x00\x00\x00\x00\x00\x00\x08\x02\x00\x00\x00")
	binary.BigEndian.PutUint32(ihdr[4:], w)
	binary.BigEndian.PutUint32(ihdr[8:], h)
	out := append([]byte("\x89PNG\r\n\x1a\n\x00\x00\x00\x0d"), ihdr...)
	return binary.BigEndian.AppendUint32(out, crc32.ChecksumIEEE(ihdr))
}
func TestLinkThumbnailRejectsHostileInput(t *testing.T) {
	for _, data := range [][]byte{[]byte("no es imagen"), hugeHeader(5000, 5000), make([]byte, 4<<20+1)} {
		if media.LinkThumbnail(data) != nil {
			t.Fatal("se aceptó imagen inválida o enorme")
		}
	}
	if jpeg, w, h := media.LinkJPEG(hugeHeader(6000, 4001)); jpeg != nil || w != 0 || h != 0 {
		t.Fatal("se aceptaron más de 24 megapíxeles")
	}
}

func TestLinkJPEGRespectsLimitForNoisyImage(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 600, 600))
	var state uint32 = 1234567
	for y := 0; y < 600; y++ {
		for x := 0; x < 600; x++ {
			state ^= state << 13
			state ^= state >> 17
			state ^= state << 5
			img.SetRGBA(x, y, color.RGBA{R: uint8(state), G: uint8(state >> 8), B: uint8(state >> 16), A: 255})
		}
	}
	var input bytes.Buffer
	if err := png.Encode(&input, img); err != nil {
		t.Fatal(err)
	}
	data, width, height := media.LinkJPEG(input.Bytes())
	if len(data) == 0 || len(data) > media.MaxLinkJPEGBytes || width != 600 || height != 600 {
		t.Fatalf("JPEG=%d %dx%d", len(data), width, height)
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width > 480 || cfg.Height > 480 {
		t.Fatalf("JPEG: %+v %v", cfg, err)
	}
}
