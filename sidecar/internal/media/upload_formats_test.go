package media

import (
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"
)

func uploadSynthetic(t *testing.T, name, kind string, data []byte) ([]byte, string, error) {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	return ReadUpload(path, kind)
}

func TestUploadDetectsAudioAndVideoByContent(t *testing.T) {
	cases := []struct {
		name string
		kind string
		data []byte
		mime string
	}{
		{"nota.m4a", "audio", syntheticMp4("M4A ", 44100, 44100*2, "soun"), "audio/mp4"},
		{"isom.m4a", "audio", syntheticMp4("isom", 44100, 44100, "soun"), "audio/mp4"},
		{"voz.mp3", "audio", syntheticMp3(4), "audio/mpeg"},
		{"voz.wav", "audio", syntheticWav(1), "audio/wav"},
		{"voz.ogg", "audio", syntheticOggOpus(2), "audio/ogg; codecs=opus"},
		{"clip.mp4", "video", syntheticMp4("isom", 90000, 90000, "vide", "soun"), "video/mp4"},
		{"clip.mov", "video", syntheticMp4("qt  ", 600, 600, "vide", "soun"), "video/quicktime"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, mime, err := uploadSynthetic(t, tc.name, tc.kind, tc.data)
			if err != nil {
				t.Fatalf("ReadUpload(%s, %s) error = %v", tc.name, tc.kind, err)
			}
			if mime != tc.mime {
				t.Fatalf("mime = %q, want %q", mime, tc.mime)
			}
			if !bytes.Equal(got, tc.data) {
				t.Fatal("uploaded bytes changed")
			}
		})
	}
}

func TestUploadAcceptsMp3WithId3Tag(t *testing.T) {
	tag := []byte{'I', 'D', '3', 4, 0, 0, 0, 0, 0, 12}
	data := append(append(tag, make([]byte, 12)...), syntheticMp3(3)...)
	if _, mime, err := uploadSynthetic(t, "con-id3.mp3", "audio", data); err != nil || mime != "audio/mpeg" {
		t.Fatalf("mp3 with ID3 = %q, %v", mime, err)
	}
}

func TestUploadRejectsDisguisedFiles(t *testing.T) {
	videoInM4a := syntheticMp4("M4A ", 44100, 44100, "vide", "soun")
	audioOnlyMp4 := syntheticMp4("isom", 44100, 44100, "soun")
	cases := []struct {
		name string
		kind string
		data []byte
	}{
		{"pagina.m4a", "audio", []byte("<html><body>hola</body></html>")},
		{"ejecutable.mp3", "audio", []byte("\x7fELF\x02\x01\x01\x00resto")},
		{"texto.m4a", "audio", []byte("esto solo es texto plano, no es audio")},
		{"video.m4a", "audio", videoInM4a},
		{"audio.mp4", "video", audioOnlyMp4},
		{"solo-sync.mp3", "audio", bytes.Repeat([]byte{0xFF, 0xFB, 0x90, 0x00}, 4)},
		{"dos-tramas.mp3", "audio", syntheticMp3(2)},
		{"basura.mp3", "audio", []byte{0xFF, 0xFB, 0x90, 0x00, 0, 1, 2, 3}},
		{"ogg-desconocido.ogg", "audio", syntheticOggPage(0, 0, 2, []byte("payload desconocido"))},
		{"texto.wav", "audio", []byte("RIFF texto sin WAVE")},
		{"marca-rara.mp4", "video", syntheticMp4("heic", 90000, 90000, "vide")},
		{"sin-moov.mp4", "video", syntheticFtyp("isom")},
		{"sin-pistas.mp4", "video", syntheticMp4("isom", 90000, 90000)},
		{"texto.mp4", "video", []byte("texto disfrazado de video")},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, mime, err := uploadSynthetic(t, tc.name, tc.kind, tc.data); err == nil {
				t.Fatalf("accepted disguised file as %q", mime)
			}
		})
	}
}

func TestUploadRejectsBrokenMp4BoxesWithoutHangingOrPanicking(t *testing.T) {
	// Caja ftyp válida seguida de una caja con tamaño absurdo (mayor que el archivo).
	badSize := append(syntheticFtyp("isom"), 0xFF, 0xFF, 0xFF, 0xF0, 'm', 'o', 'o', 'v')
	// Caja con tamaño menor que su cabecera.
	shortBox := append(syntheticFtyp("isom"), 0, 0, 0, 4, 'm', 'o', 'o', 'v', 0, 0, 0, 0)
	// moov que dice extenderse más allá del archivo.
	truncatedMoov := append(syntheticFtyp("M4A "), 0, 0, 0x10, 0, 'm', 'o', 'o', 'v', 0, 0, 0, 0)
	// Tamaño de 64 bits absurdo.
	large := append(syntheticFtyp("M4A "), 0, 0, 0, 1, 'm', 'o', 'o', 'v', 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xF8)
	// Caja de tamaño cero dentro de moov sin pistas.
	zeroTrak := syntheticFtyp("M4A ")
	zeroTrakBody := append(syntheticMvhd(44100, 44100), 0, 0, 0, 0, 't', 'r', 'a', 'k')
	zeroTrak = append(zeroTrak, syntheticBox("moov", zeroTrakBody)...)
	for name, data := range map[string][]byte{
		"grande": badSize, "corta": shortBox, "moov-truncado": truncatedMoov,
		"64bits": large, "cero": zeroTrak,
	} {
		t.Run(name, func(t *testing.T) {
			if _, mime, err := uploadSynthetic(t, "roto.m4a", "audio", data); err == nil {
				t.Fatalf("accepted broken container as %q", mime)
			}
		})
	}
	// Un moov con tamaño declarado menor que su contenido no debe leer fuera.
	var inner []byte
	inner = append(inner, syntheticHdlr("soun")...)
	inner = binary.BigEndian.AppendUint32(inner, 8)
	inner = append(inner, []byte("trak")...)
	if _, mime, err := uploadSynthetic(t, "roto.m4a", "audio", append(syntheticFtyp("M4A "), syntheticBox("moov", inner)...)); err == nil {
		t.Fatalf("accepted malformed trak as %q", mime)
	}
}

func TestUploadDocumentsZipMarkdownJson(t *testing.T) {
	cases := []struct {
		name string
		data []byte
		mime string
	}{
		{"copia.zip", []byte("PK\x03\x04contenido sintetico de zip"), "application/zip"},
		{"notas.md", []byte("# Notas\n\n- uno\n- dos\n"), "text/markdown"},
		{"datos.json", []byte("{\"ok\":true,\"n\":2}\n"), "application/json"},
		{"informe.pdf", []byte("%PDF-1.7 sintetico"), "application/pdf"},
		{"lista.txt", []byte("hola\n"), "text/plain"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, mime, err := uploadSynthetic(t, tc.name, "document", tc.data); err != nil {
				t.Fatalf("ReadUpload(%s) error = %v", tc.name, err)
			} else if mime != tc.mime {
				t.Fatalf("mime = %q, want %q", mime, tc.mime)
			}
		})
	}
}

func TestUploadDocumentsStillRejectScriptsExecutablesAndHtml(t *testing.T) {
	cases := []struct {
		name string
		kind string
		data []byte
	}{
		{"script.md", "document", []byte("#!/bin/sh\necho hola\n")},
		{"pagina.md", "document", []byte("<html><script>alert(1)</script></html>")},
		{"pagina.json", "document", []byte("<HTML>no es json</HTML>")},
		{"roto.json", "document", []byte("{no es json}")},
		{"binario.md", "document", []byte("texto\x00con byte nulo")},
		{"exe.zip", "document", []byte("MZ\x90\x00ejecutable")},
		{"script.zip", "document", []byte("#!/bin/sh\n")},
		{"notas.sh", "document", []byte("#!/bin/sh\n")},
		{"pagina.html", "document", []byte("<html></html>")},
		{"programa.exe", "document", []byte("MZ")},
		{"atajo.desktop", "document", []byte("[Desktop Entry]")},
		{"zip-como-imagen.png", "image", []byte("PK\x03\x04")},
		{"md-como-audio.mp3", "audio", []byte("# notas")},
		{"pdf-falso.pdf", "document", []byte("esto no es un pdf")},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, mime, err := uploadSynthetic(t, tc.name, tc.kind, tc.data); err == nil {
				t.Fatalf("accepted blocked file as %q", mime)
			}
		})
	}
}
