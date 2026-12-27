// RUTA FINAL: sidecar/internal/media/outgoing_test.go
// Al colocar: copiar sin el sufijo .txt. Contrato en .pipeline/logs/v160-t3g-pruebas.md
package media

import (
	"bytes"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"testing"
)

// syntheticWebP crea un contenedor VP8X válido del tamaño pedido (sin imagen real).
func syntheticWebP(w, h, total int, animated bool) []byte {
	vp8x := make([]byte, 10)
	if animated {
		vp8x[0] = 0x02
	}
	put24 := func(b []byte, v int) { b[0], b[1], b[2] = byte(v), byte(v>>8), byte(v>>16) }
	put24(vp8x[4:], w-1)
	put24(vp8x[7:], h-1)
	chunk := func(id string, data []byte) []byte {
		out := append([]byte(id), binary.LittleEndian.AppendUint32(nil, uint32(len(data)))...)
		out = append(out, data...)
		if len(data)%2 == 1 {
			out = append(out, 0)
		}
		return out
	}
	body := append([]byte("WEBP"), chunk("VP8X", vp8x)...)
	if pad := total - 8 - len(body) - 8; pad > 0 {
		body = append(body, chunk("VP8 ", make([]byte, pad))...)
	} else {
		body = append(body, chunk("VP8 ", make([]byte, 16))...)
	}
	return append(append([]byte("RIFF"), binary.LittleEndian.AppendUint32(nil, uint32(len(body)))...), body...)
}

func TestInspectStickerAccepts(t *testing.T) {
	info, err := InspectSticker(syntheticWebP(512, 512, 2000, false))
	if err != nil || info.Width != 512 || info.Height != 512 || info.Animated {
		t.Fatalf("%+v %v", info, err)
	}
	if info, err = InspectSticker(syntheticWebP(256, 512, 900<<10, true)); err != nil || !info.Animated {
		t.Fatalf("animado de 900 KB: %+v %v", info, err)
	}
}

func TestInspectStickerRejectsFakeAndHuge(t *testing.T) {
	var fake bytes.Buffer
	_ = png.Encode(&fake, image.NewRGBA(image.Rect(0, 0, 8, 8)))
	good := syntheticWebP(100, 100, 2000, false)
	lying := append([]byte(nil), good...)
	binary.LittleEndian.PutUint32(lying[4:], 1<<30)
	for name, data := range map[string][]byte{
		"png con nombre webp": fake.Bytes(), "vacío": {}, "solo cabecera": []byte("RIFF\x04\x00\x00\x00WEBP"),
		"cortado": good[:40], "tamaño mentido": lying,
		"ancho 513": syntheticWebP(513, 100, 2000, false), "alto 513": syntheticWebP(100, 513, 2000, false),
	} {
		if _, err := InspectSticker(data); !errors.Is(err, ErrUnsupportedFormat) {
			t.Errorf("%s: %v", name, err)
		}
	}
	for name, data := range map[string][]byte{
		"fijo de 501 KB": syntheticWebP(512, 512, 501<<10, false), "animado de 1025 KB": syntheticWebP(512, 512, 1025<<10, true),
	} {
		if _, err := InspectSticker(data); !errors.Is(err, ErrTooLarge) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// jpegWithExif inserta un APP1 con orientación y un rastro que simula el GPS.
func jpegWithExif(t *testing.T, w, h, orientation int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for x := 0; x < w; x++ {
		for y := 0; y < h; y++ {
			img.Set(x, y, color.RGBA{uint8(x), uint8(y), 90, 255})
		}
	}
	var b bytes.Buffer
	if err := jpeg.Encode(&b, img, nil); err != nil {
		t.Fatal(err)
	}
	tiff := []byte{'M', 'M', 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, byte(orientation), 0, 0, 0, 0, 0, 0}
	payload := append(append([]byte("Exif\x00\x00"), tiff...), []byte("GPS-SECRETO-19.4326 Camara-X")...)
	app1 := append([]byte{0xff, 0xe1}, binary.BigEndian.AppendUint16(nil, uint16(len(payload)+2))...)
	out := append([]byte{}, b.Bytes()[:2]...)
	out = append(out, append(app1, payload...)...)
	return append(out, b.Bytes()[2:]...)
}

func TestPrepareStatusPhotoStripsMetadataAndOrients(t *testing.T) {
	out, err := PrepareStatusPhoto(jpegWithExif(t, 40, 20, 6))
	if err != nil {
		t.Fatal(err)
	}
	for _, secret := range []string{"GPS-SECRETO", "Camara-X", "Exif"} {
		if bytes.Contains(out, []byte(secret)) {
			t.Fatalf("quedó %q", secret)
		}
	}
	if w, h := ImageDimensions(out); w != 20 || h != 40 {
		t.Fatalf("orientación 6: %dx%d", w, h)
	}
}

func TestPrepareStatusPhotoPNGDropsTextAndRejectsOthers(t *testing.T) {
	var b bytes.Buffer
	_ = png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 10, 10)))
	raw := b.Bytes()
	chunk := []byte("tEXtGPS\x00SECRET")
	text := append(binary.BigEndian.AppendUint32(nil, uint32(len(chunk)-4)), chunk...)
	text = binary.BigEndian.AppendUint32(text, crc32.ChecksumIEEE(chunk))
	withText := append(append(append([]byte{}, raw[:33]...), text...), raw[33:]...)
	out, err := PrepareStatusPhoto(withText)
	if err != nil || bytes.Contains(out, []byte("SECRET")) {
		t.Fatalf("el PNG con texto debe aceptarse limpio: %v", err)
	}
	if _, err = PrepareStatusPhoto(raw); err != nil {
		t.Fatal(err)
	}
	bomb := append([]byte{}, raw...)
	binary.BigEndian.PutUint32(bomb[16:], 60000)
	binary.BigEndian.PutUint32(bomb[20:], 60000)
	for name, data := range map[string][]byte{"webp": syntheticWebP(10, 10, 100, false), "texto": []byte("hola"), "bomba": bomb} {
		if _, err := PrepareStatusPhoto(data); err == nil {
			t.Errorf("%s debía fallar", name)
		}
	}
}
