package store

import (
	"github.com/nyaruka/phonenumbers"
	"go.mau.fi/whatsmeow/types"
	"strings"
	"unicode"
)

// CleanName recorta espacios y caracteres invisibles; vacío si no queda texto.
func CleanName(name string) string {
	invisible := func(r rune) bool {
		return unicode.IsSpace(r) || unicode.Is(unicode.Cf, r) || unicode.Is(unicode.Cc, r)
	}
	cleaned := strings.TrimFunc(name, invisible)
	if cleaned == "" {
		return ""
	}
	for _, r := range cleaned {
		if !invisible(r) {
			return cleaned
		}
	}
	return ""
}

// FirstValidName elige el primer candidato con texto visible.
func FirstValidName(candidates ...string) string {
	for _, candidate := range candidates {
		if name := CleanName(candidate); name != "" {
			return name
		}
	}
	return ""
}

// FallbackName nunca presenta identificadores técnicos como nombres.
func FallbackName(jid types.JID) string {
	switch jid.Server {
	case types.GroupServer:
		return "Grupo sin nombre"
	case types.DefaultUserServer:
		if jid.User != "" && strings.Trim(jid.User, "0123456789") == "" {
			raw := "+" + jid.User
			if n, err := phonenumbers.Parse(raw, ""); err == nil {
				return phonenumbers.Format(n, phonenumbers.INTERNATIONAL)
			}
			return raw
		}
	}
	return "Contacto sin nombre"
}
