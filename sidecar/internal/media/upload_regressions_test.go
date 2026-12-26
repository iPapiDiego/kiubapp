package media

import (
	"bytes"
	"encoding/binary"
	"path/filepath"
	"testing"
	"unicode/utf16"
)

func latin1Bytes(s string) []byte {
	out := make([]byte, 0, len(s))
	for _, r := range s {
		out = append(out, byte(r))
	}
	return out
}

// syntheticUtf16 codifica el texto con BOM UTF-16LE o UTF-16BE.
func syntheticUtf16(text string, little bool) []byte {
	out := []byte{0xFE, 0xFF}
	if little {
		out = []byte{0xFF, 0xFE}
	}
	for _, unit := range utf16.Encode([]rune(text)) {
		var pair [2]byte
		if little {
			binary.LittleEndian.PutUint16(pair[:], unit)
		} else {
			binary.BigEndian.PutUint16(pair[:], unit)
		}
		out = append(out, pair[:]...)
	}
	return out
}

func TestUploadTextDocumentsAcceptLatin1AndWindows1252(t *testing.T) {
	// Excel en español guarda CSV en Windows-1252: ñ, tildes, € y comillas tipográficas.
	csv := append([]byte("nombre;importe\r\n"), latin1Bytes("Se\xf1or;10 \x80\r\n\x93nota\x94;2\r\n")...)
	lat := latin1Bytes("Resumen del a\xf1o: ma\xf1ana revisi\xf3n\r\n")
	cases := []struct {
		name string
		data []byte
		mime string
	}{
		{"excel.csv", csv, "text/csv"},
		{"notas.txt", lat, "text/plain"},
		{"notas.md", append([]byte("# Informe\n"), lat...), "text/markdown"},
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

func TestUploadTextDocumentsAcceptUtf16WithBom(t *testing.T) {
	for _, little := range []bool{true, false} {
		name := "be"
		if little {
			name = "le"
		}
		for _, tc := range []struct {
			file string
			text string
			mime string
		}{
			{"lista.csv", "nombre;importe\r\nSeñor;10 €\r\n", "text/csv"},
			{"notas.txt", "Mañana revisión\r\n", "text/plain"},
			{"notas.md", "# Informe\n\nMañana revisión\n", "text/markdown"},
			{"datos.json", "{\"nombre\":\"Señor\",\"n\":2}", "application/json"},
		} {
			t.Run(name+"/"+tc.file, func(t *testing.T) {
				data := syntheticUtf16(tc.text, little)
				if _, mime, err := uploadSynthetic(t, tc.file, "document", data); err != nil {
					t.Fatalf("ReadUpload(%s) error = %v", tc.file, err)
				} else if mime != tc.mime {
					t.Fatalf("mime = %q, want %q", mime, tc.mime)
				}
			})
		}
	}
}

func TestUploadTextDocumentsStillRejectBinaryHtmlScriptsAndInvalidJson(t *testing.T) {
	cases := []struct {
		name string
		data []byte
	}{
		{"nulo.csv", []byte("col1;col2\n1;\x002\n")},
		{"control.txt", []byte("texto\x01con control\n")},
		{"binario.md", []byte{0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A}},
		{"pagina.md", []byte("<html><body>hola</body></html>")},
		{"script.txt", []byte("#!/bin/sh\necho hola\n")},
		{"script-utf16.csv", syntheticUtf16("#!/bin/sh\n", true)},
		{"pagina-utf16.md", syntheticUtf16("<html><body>hola</body></html>", false)},
		{"exe.txt", []byte("MZ\x90\x00ejecutable")},
		{"json-roto.json", syntheticUtf16(`{"a":}`, false)},
		{"roto.json", []byte("{\"nombre\":\"Señor\",}")},
		{"nulo.json", []byte("{\"a\":\"x\x00y\"}")},
		{"utf16-roto.json", syntheticUtf16("{no es json}", true)},
		{"html-utf16.json", syntheticUtf16("<html></html>", true)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, mime, err := uploadSynthetic(t, tc.name, "document", tc.data); err == nil {
				t.Fatalf("accepted blocked text as %q", mime)
			}
		})
	}
}

func TestUploadMp4AcceptsTrailingBytesAndCommonIsoBrands(t *testing.T) {
	audio := syntheticMp4("M4A ", 44100, 44100*2, "soun")
	video := syntheticMp4("isom", 90000, 90000*2, "vide", "soun")
	trailing := []byte("sobrante al final que no es una caja")
	moovOnly := append(syntheticMvhd(44100, 44100), syntheticTrak("soun", 44100, 44100)...)
	audioTrailing := append(append(syntheticFtyp("M4A "), syntheticBox("moov", moovOnly)...), trailing...)
	cases := []struct {
		name string
		kind string
		data []byte
		mime string
	}{
		{"audio-con-sobrante.m4a", "audio", append(append([]byte{}, audio...), trailing...), "audio/mp4"},
		{"video-con-sobrante.mp4", "video", append(append([]byte{}, video...), 0xFF, 0xFF, 0xFF, 0xF0, 'm', 'o', 'o', 'v'), "video/mp4"},
		{"audio-solo-ftyp-moov.m4a", "audio", audioTrailing, "audio/mp4"},
		{"iso4.mp4", "video", syntheticMp4("iso4", 90000, 90000, "vide", "soun"), "video/mp4"},
		{"iso5.mp4", "video", syntheticMp4("iso5", 90000, 90000, "vide", "soun"), "video/mp4"},
		{"iso6.mp4", "video", syntheticMp4("iso6", 90000, 90000, "vide", "soun"), "video/mp4"},
		{"MSNV.mp4", "video", syntheticMp4("MSNV", 90000, 90000, "vide", "soun"), "video/mp4"},
		{"3gp4.mp4", "video", syntheticMp4("3gp4", 90000, 90000, "vide", "soun"), "video/mp4"},
		{"3gp5.mp4", "video", syntheticMp4("3gp5", 90000, 90000, "vide", "soun"), "video/mp4"},
		{"iso5-m4a.m4a", "audio", syntheticMp4("iso5", 44100, 44100, "soun"), "audio/mp4"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, mime, err := uploadSynthetic(t, tc.name, tc.kind, tc.data); err != nil {
				t.Fatalf("ReadUpload(%s) error = %v", tc.name, err)
			} else if mime != tc.mime {
				t.Fatalf("mime = %q, want %q", mime, tc.mime)
			}
		})
	}
	// Un tamaño falso antes de moov sigue rechazándose y no entra en bucle.
	fakeBeforeMoov := append(syntheticFtyp("isom"), 0x7F, 0xFF, 0xFF, 0xFF, 'm', 'd', 'a', 't')
	fakeBeforeMoov = append(fakeBeforeMoov, syntheticBox("moov", syntheticMvhd(90000, 90000))...)
	if _, mime, err := uploadSynthetic(t, "roto.mp4", "video", fakeBeforeMoov); err == nil {
		t.Fatalf("accepted fake mdat size as %q", mime)
	}
	// Un mp4 sin moov pero con sobrantes sigue rechazado.
	if _, mime, err := uploadSynthetic(t, "sin-moov.mp4", "video", append(syntheticFtyp("isom"), trailing...)); err == nil {
		t.Fatalf("accepted missing moov as %q", mime)
	}
}

func syntheticVorbisHeader(sampleRate uint32) []byte {
	head := make([]byte, 30)
	head[0] = 1
	copy(head[1:], "vorbis")
	head[11] = 2
	binary.LittleEndian.PutUint32(head[12:16], sampleRate)
	head[28] = 0x86
	head[29] = 1
	return head
}

func syntheticOggVorbis(sampleRate uint32, seconds int) []byte {
	first := syntheticOggPage(0, 0, 2, syntheticVorbisHeader(sampleRate))
	last := syntheticOggPage(uint64(sampleRate)*uint64(seconds), 1, 4, []byte("audio"))
	return append(first, last...)
}

func TestUploadAcceptsOggVorbisAndMeasuresItWhenPossible(t *testing.T) {
	vorbis := syntheticOggVorbis(44100, 2)
	if _, mime, err := uploadSynthetic(t, "musica.ogg", "audio", vorbis); err != nil {
		t.Fatalf("ReadUpload(vorbis) error = %v", err)
	} else if mime != "audio/ogg" {
		t.Fatalf("vorbis mime = %q, want audio/ogg", mime)
	}
	if seconds, ok := AudioDuration(vorbis, "audio/ogg"); !ok || seconds != 2 {
		t.Fatalf("vorbis duration = %d, %v; want 2", seconds, ok)
	}
	// Cabecera Vorbis mínima sin granule: se acepta y la duración queda desconocida.
	headerOnly := syntheticOggPage(0, 0, 2, syntheticVorbisHeader(48000))
	if _, mime, err := uploadSynthetic(t, "cabecera.ogg", "audio", headerOnly); err != nil {
		t.Fatalf("ReadUpload(vorbis header only) error = %v", err)
	} else if mime != "audio/ogg" {
		t.Fatalf("header-only vorbis mime = %q, want audio/ogg", mime)
	}
	if seconds, ok := AudioDuration(headerOnly, "audio/ogg"); ok || seconds != 0 {
		t.Fatalf("header-only vorbis duration = %d, %v; want unknown", seconds, ok)
	}
}

func TestUploadOfficeDocumentsUseRealMimeAndCacheExtension(t *testing.T) {
	zipContent := []byte("PK\x03\x04contenido ofimatico sintetico")
	oleContent := []byte{0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1, 0x00, 0x00}
	cases := []struct {
		name string
		data []byte
		mime string
		ext  string
	}{
		{"informe.docx", zipContent, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".docx"},
		{"hoja.xlsx", zipContent, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".xlsx"},
		{"charla.pptx", zipContent, "application/vnd.openxmlformats-officedocument.presentationml.presentation", ".pptx"},
		{"texto.odt", zipContent, "application/vnd.oasis.opendocument.text", ".odt"},
		{"calculo.ods", zipContent, "application/vnd.oasis.opendocument.spreadsheet", ".ods"},
		{"presentacion.odp", zipContent, "application/vnd.oasis.opendocument.presentation", ".odp"},
		{"antiguo.doc", oleContent, "application/msword", ".doc"},
		{"antiguo.xls", oleContent, "application/vnd.ms-excel", ".xls"},
		{"antiguo.ppt", oleContent, "application/vnd.ms-powerpoint", ".ppt"},
		{"rtf-doc.doc", []byte("{\\rtf1\\ansi hola}"), "application/msword", ".doc"},
	}
	cache := testCache(t, 1<<20)
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, mime, err := uploadSynthetic(t, tc.name, "document", tc.data); err != nil {
				t.Fatalf("ReadUpload(%s) error = %v", tc.name, err)
			} else if mime != tc.mime {
				t.Fatalf("mime = %q, want %q", mime, tc.mime)
			}
			if got := extension(tc.mime); got != tc.ext {
				t.Fatalf("extension(%q) = %q, want %q", tc.mime, got, tc.ext)
			}
			path, _, err := cache.Put("chat", "id-"+tc.ext, tc.mime, bytes.NewReader(tc.data))
			if err != nil {
				t.Fatal(err)
			}
			if got := filepath.Ext(path); got != tc.ext {
				t.Fatalf("cache path %q ext = %q, want %q", path, got, tc.ext)
			}
			if again, ok := cache.Get("chat", "id-"+tc.ext, tc.mime); !ok || again != path {
				t.Fatalf("cache Get = %q, %v; want %q", again, ok, path)
			}
		})
	}
}
