package waclient

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

func TestOfflineStatusCommandsReturnErrOffline(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	path := "/tmp/estado.jpg"
	caption := "hola"
	clientID := richClientID
	id := "S1"
	cases := map[string]protocol.F5Args{
		"status_privacy":    {},
		"status_post_photo": {Path: &path, Caption: &caption, ClientID: &clientID},
		"status_delete":     {ID: &id},
	}
	for cmd, args := range cases {
		if _, err := c.F5(cmd, args); err == nil || !errors.Is(err, ErrOffline) {
			t.Fatalf("%s sin conexión: %v (quería ErrOffline)", cmd, err)
		}
	}
}

func stickerHash(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// syntheticStickerWithMetadata arma un WebP VP8X válido con EXIF y XMP.
func syntheticStickerWithMetadata() (raw []byte, cleanFlags byte) {
	chunk := func(id string, data []byte) []byte {
		out := append([]byte(id), binary.LittleEndian.AppendUint32(nil, uint32(len(data)))...)
		out = append(out, data...)
		if len(data)%2 == 1 {
			out = append(out, 0)
		}
		return out
	}
	const w, h = 64, 64
	vp8x := make([]byte, 10)
	vp8x[0] = 0x02 | 0x04 | 0x08 | 0x10 // animación + XMP + EXIF + alpha
	put24 := func(b []byte, v int) { b[0], b[1], b[2] = byte(v), byte(v>>8), byte(v>>16) }
	put24(vp8x[4:], w-1)
	put24(vp8x[7:], h-1)
	vp8 := make([]byte, 16)
	vp8[3], vp8[4], vp8[5] = 0x9d, 0x01, 0x2a
	binary.LittleEndian.PutUint16(vp8[6:8], w)
	binary.LittleEndian.PutUint16(vp8[8:10], h)
	body := append([]byte("WEBP"), chunk("VP8X", vp8x)...)
	body = append(body, chunk("VP8 ", vp8)...)
	body = append(body, chunk("EXIF", []byte("Exif\x00\x00GPS-SECRETO-19.4326"))...)
	body = append(body, chunk("XMP ", []byte("<x:xmpmeta>Camara-SECRETA</x:xmpmeta>"))...)
	raw = append([]byte("RIFF"), binary.LittleEndian.AppendUint32(nil, uint32(len(body)))...)
	raw = append(raw, body...)
	return raw, 0x02 | 0x10
}

func checkWebPChunks(t *testing.T, data []byte, wantFlags byte) {
	t.Helper()
	if len(data) < 20 || string(data[:4]) != "RIFF" || string(data[8:12]) != "WEBP" {
		t.Fatalf("no es WebP: % x", data[:min(len(data), 12)])
	}
	if int(binary.LittleEndian.Uint32(data[4:8]))+8 != len(data) {
		t.Fatalf("tamaño RIFF incorrecto: %d para %d bytes", binary.LittleEndian.Uint32(data[4:8]), len(data))
	}
	var flags byte
	seenVP8X := false
	for pos := 12; pos < len(data); {
		if pos+8 > len(data) {
			t.Fatalf("cabecera de bloque cortada en %d", pos)
		}
		id := string(data[pos : pos+4])
		size := int(binary.LittleEndian.Uint32(data[pos+4 : pos+8]))
		pos += 8
		if size < 0 || pos+size > len(data) {
			t.Fatalf("bloque %q grande: %d", id, size)
		}
		if id == "EXIF" || id == "XMP " {
			t.Fatalf("bloque %q no se quitó", id)
		}
		if id == "VP8X" {
			if size != 10 {
				t.Fatalf("VP8X de %d bytes", size)
			}
			flags, seenVP8X = data[pos], true
		}
		pos += size
		if size%2 == 1 {
			pos++
		}
	}
	if !seenVP8X || flags != wantFlags {
		t.Fatalf("marcas VP8X = %#x (visto=%v), quería %#x", flags, seenVP8X, wantFlags)
	}
	if bytes.Contains(data, []byte("GPS-SECRETO")) || bytes.Contains(data, []byte("Camara-SECRETA")) {
		t.Fatal("quedaron metadatos EXIF/XMP en el WebP")
	}
}

func TestStickerImportAndReceivedSaveStripExifAndXmp(t *testing.T) {
	raw, wantFlags := syntheticStickerWithMetadata()
	c := richClient(t)
	path := filepath.Join(t.TempDir(), "con-metadatos.webp")
	if err := os.WriteFile(path, raw, 0600); err != nil {
		t.Fatal(err)
	}
	imported, err := c.importSticker(path)
	if err != nil {
		t.Fatal(err)
	}
	if imported.ID == stickerHash(raw) {
		t.Fatal("el id es del WebP con metadatos; debe ser el de los bytes limpios")
	}
	if imported.Width != 64 || imported.Height != 64 || !imported.Saved {
		t.Fatalf("sticker importado: %+v", imported)
	}
	stored, meta, err := c.chats.GetSticker(imported.ID)
	if err != nil || meta.ID != imported.ID {
		t.Fatalf("biblioteca: %+v %v", meta, err)
	}
	checkWebPChunks(t, stored, wantFlags)
	if stickerHash(stored) != imported.ID {
		t.Fatal("el id no es sha256 de los bytes limpios guardados")
	}
	if _, _, err := c.chats.GetSticker(stickerHash(raw)); err == nil {
		t.Fatal("se guardó también la versión con metadatos")
	}
	// Un recibido reciente (caché) también se guarda limpio.
	raw2, wantFlags2 := syntheticStickerWithMetadata()
	raw2[45] ^= 0x01 // cambia el contenido de la imagen, no los metadatos
	path2 := filepath.Join(t.TempDir(), "recibido.webp")
	if err := os.WriteFile(path2, raw2, 0600); err != nil {
		t.Fatal(err)
	}
	c.noteStickerPath(path2)
	_, recent, err := c.chats.ListStickers()
	if err != nil || len(recent) == 0 {
		t.Fatalf("recientes: %+v %v", recent, err)
	}
	if recent[0].ID == stickerHash(raw2) {
		t.Fatal("el reciente guardó el id del WebP con metadatos")
	}
	recentData, _, err := c.chats.GetSticker(recent[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	checkWebPChunks(t, recentData, wantFlags2)
	if stickerHash(recentData) != recent[0].ID {
		t.Fatal("el id del reciente no es sha256 de los bytes limpios")
	}
	// Guardar uno recibido desde un mensaje.
	raw3, wantFlags3 := syntheticStickerWithMetadata()
	raw3[46] ^= 0x01
	chat := destJID().String()
	msgID := "STK3"
	if _, _, err := c.media.Put(chat, msgID, "image/webp", bytes.NewReader(raw3)); err != nil {
		t.Fatal(err)
	}
	m := store.Message{ID: msgID, ChatJID: chat, SenderJID: chat, Kind: "sticker", Timestamp: 1,
		Media: &store.Media{MIME: "image/webp", Size: uint64(len(raw3)), Width: 64, Height: 64}}
	if err := c.chats.PutMessage(m); err != nil {
		t.Fatal(err)
	}
	out, err := c.stickerSaveMessage(context.Background(), types.NewJID("222", types.DefaultUserServer), msgID)
	if err != nil {
		t.Fatal(err)
	}
	saved := out.(map[string]any)["sticker"].(Sticker)
	if saved.ID == stickerHash(raw3) || !saved.Saved {
		t.Fatalf("guardado recibido: %+v", saved)
	}
	savedData, _, err := c.chats.GetSticker(saved.ID)
	if err != nil {
		t.Fatal(err)
	}
	checkWebPChunks(t, savedData, wantFlags3)
	if stickerHash(savedData) != saved.ID {
		t.Fatal("el id del guardado no es sha256 de los bytes limpios")
	}
}
