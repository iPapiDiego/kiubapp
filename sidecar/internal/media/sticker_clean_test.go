package media

import (
	"bytes"
	"encoding/binary"
	"errors"
	"testing"
)

func testWebPChunk(id string, payload []byte) []byte {
	out := append([]byte(id), binary.LittleEndian.AppendUint32(nil, uint32(len(payload)))...)
	out = append(out, payload...)
	if len(payload)%2 == 1 {
		out = append(out, 0)
	}
	return out
}

func testStickerWebPWithMetadata() (raw []byte, wantFlags byte) {
	vp8x := make([]byte, 10)
	vp8x[0] = 0x02 | 0x04 | 0x08 | 0x10 | 0x20
	put24 := func(b []byte, v int) { b[0], b[1], b[2] = byte(v), byte(v>>8), byte(v>>16) }
	put24(vp8x[4:], 63)
	put24(vp8x[7:], 63)
	vp8 := make([]byte, 16)
	vp8[3], vp8[4], vp8[5] = 0x9d, 0x01, 0x2a
	binary.LittleEndian.PutUint16(vp8[6:8], 64)
	binary.LittleEndian.PutUint16(vp8[8:10], 64)
	body := append([]byte("WEBP"), testWebPChunk("VP8X", vp8x)...)
	body = append(body, testWebPChunk("EXIF", []byte("Exif\x00\x00GPS-SECRETO!"))...)
	body = append(body, testWebPChunk("VP8 ", vp8)...)
	body = append(body, testWebPChunk("XMP ", []byte("<x:xmpmeta>Camara-SECRETA</x:xmpmeta>"))...)
	raw = append([]byte("RIFF"), binary.LittleEndian.AppendUint32(nil, uint32(len(body)))...)
	raw = append(raw, body...)
	return raw, 0x02 | 0x10 | 0x20
}

func TestCleanStickerStripsExifAndXmpAndFixesRiff(t *testing.T) {
	raw, wantFlags := testStickerWebPWithMetadata()
	clean, err := CleanSticker(raw)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(clean, []byte("GPS-SECRETO")) || bytes.Contains(clean, []byte("Camara-SECRETA")) {
		t.Fatal("quedaron metadatos")
	}
	if bytes.Contains(clean, []byte("EXIF")) || bytes.Contains(clean, []byte("XMP ")) {
		t.Fatal("quedaron bloques EXIF/XMP")
	}
	if int(binary.LittleEndian.Uint32(clean[4:8]))+8 != len(clean) {
		t.Fatalf("RIFF size %d para %d bytes", binary.LittleEndian.Uint32(clean[4:8]), len(clean))
	}
	// VP8X está en el primer bloque tras la cabecera: cabecera 12 + 8 de chunk.
	if flags := clean[20]; flags != wantFlags {
		t.Fatalf("marcas VP8X = %#x, quería %#x", flags, wantFlags)
	}
	info, err := InspectSticker(clean)
	if err != nil || info.Width != 64 || info.Height != 64 || !info.Animated {
		t.Fatalf("sticker limpio: %+v %v", info, err)
	}
	// Un WebP sin metadatos se conserva byte a byte.
	again, err := CleanSticker(clean)
	if err != nil || !bytes.Equal(again, clean) {
		t.Fatalf("sin metadatos cambió: %v", err)
	}
	if _, err := CleanSticker([]byte("RIFF\x04\x00\x00\x00WEBP")); !errors.Is(err, ErrUnsupportedFormat) {
		t.Fatalf("contenedor inválido: %v", err)
	}
}
