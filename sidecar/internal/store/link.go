package store

import (
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

const (
	MaxLinkTitleRunes       = 200
	MaxLinkDescriptionRunes = 500
	MaxLinkURLBytes         = 2048
)

// LinkPreview es la vista previa que ya trae un mensaje de texto. Nada se
// descarga ni se visita; la miniatura vive en media_sources.
type LinkPreview struct {
	URL         string `json:"url"`
	Domain      string `json:"domain"`
	Title       string `json:"title"`
	Description string `json:"description"`
	HasThumb    bool   `json:"has_thumb"`
	Width       int    `json:"width,omitempty"`
	Height      int    `json:"height,omitempty"`
}

// CleanLinkText deja texto plano de una línea: sin controles ni marcas de
// dirección que puedan disfrazar lo que se lee, y con tope de runas. Normaliza
// a NFKC para que las letras «de fantasía» de ancho completo se lean normales,
// conservando emojis y tildes; el dominio no pasa por aquí.
func CleanLinkText(s string, limit int) string {
	s = norm.NFKC.String(ClipRunes(s, limit*4))
	s = strings.Map(func(r rune) rune {
		switch {
		case unicode.IsSpace(r):
			return ' '
		case r == '\u200d':
			return r
		case unicode.IsControl(r), unicode.Is(unicode.Cf, r), r == unicode.ReplacementChar:
			return -1
		}
		return r
	}, s)
	return strings.TrimSpace(ClipRunes(strings.Join(strings.Fields(s), " "), limit))
}

// clamp normaliza también los textos de tarjetas ya guardadas al leerlas, sin
// reescribir la base. URL y dominio quedan intactos a propósito.
func (l *LinkPreview) clamp() {
	if l != nil {
		l.Title = ClipRunes(norm.NFKC.String(l.Title), MaxLinkTitleRunes)
		l.Description = ClipRunes(norm.NFKC.String(l.Description), MaxLinkDescriptionRunes)
	}
}
