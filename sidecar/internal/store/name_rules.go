package store

import (
	"strings"
	"unicode"
)

// PublicName valida un nombre elegido por su propio dueño: sin ninguna letra,
// cifra ni emoji («.», «~», «-») no sirve. La agenda no pasa por aquí.
func PublicName(name string) string {
	name = CleanName(name)
	// U+FE0F convierte un signo en emoji (‼️, ©️).
	if strings.ContainsRune(name, 0xFE0F) || strings.IndexFunc(name, namingRune) >= 0 {
		return name
	}
	return ""
}

func namingRune(r rune) bool {
	return unicode.IsLetter(r) || unicode.IsNumber(r) || r >= 0x1F000 ||
		(unicode.Is(unicode.So, r) && r >= 0x2300 && r <= 0x2BFF)
}
