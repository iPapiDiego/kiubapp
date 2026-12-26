package media

import "testing"

func TestUploadTextDocumentsAllowHtmlLikeContentInsideNormalDocuments(t *testing.T) {
	cases := []struct {
		name string
		data []byte
		mime string
	}{
		{
			"datos.json",
			[]byte(`{"html":"<html><body>hola</body></html>","script":"<script>alert(1)</script>"}`),
			"application/json",
		},
		{
			"informe.md",
			[]byte("# Notas\n\n```html\n<html>\n<body>hola</body>\n</html>\n```\n\n<script>ejemplo</script>\n"),
			"text/markdown",
		},
		{
			"notas.txt",
			[]byte("Ejemplo de etiqueta: <script>alert(1)</script> y también <html>\n"),
			"text/plain",
		},
		{
			"tabla.csv",
			[]byte("id;texto\n1;\"<script>alert(1)</script>\"\n2;\"<!doctype html>\"\n"),
			"text/csv",
		},
		{
			"comentario.md",
			[]byte("\n\nTexto normal antes de <html> dentro de una frase.\n"),
			"text/markdown",
		},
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

func TestUploadTextDocumentsStillRejectHtmlDocumentsAndShebangs(t *testing.T) {
	cases := []struct {
		name string
		data []byte
	}{
		{"espacios.md", []byte(" \t\r\n <html><body>hola</body></html>")},
		{"bom.txt", append([]byte{0xEF, 0xBB, 0xBF}, []byte("  <!DOCTYPE HTML><html></html>")...)},
		{"comentario.md", []byte("<!-- licencia -->\n  <html><script>alert(1)</script></html>")},
		{"varios-comentarios.txt", []byte("<!-- uno --> <!-- dos --><!doctype html><body>x</body>")},
		{"script.md", []byte("  <script>alert(1)</script>")},
		{"shebang.csv", []byte("#!/bin/sh\necho hola\n")},
		{"shebang-espacios.txt", []byte("  #!/usr/bin/env python3\nprint(1)\n")},
		{"hipertexto.md", []byte("<!-- nota --> <HTML lang=\"es\"><body>x</body></html>")},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, mime, err := uploadSynthetic(t, tc.name, "document", tc.data); err == nil {
				t.Fatalf("accepted blocked text as %q", mime)
			}
		})
	}
}
