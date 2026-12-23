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
	cleaned = strings.TrimFunc(ClipRunes(cleaned, MaxNameRunes), invisible)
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

const (
	fallbackContact   = "Contacto sin nombre"
	fallbackGroup     = "Grupo sin nombre"
	fallbackChannel   = "Canal sin nombre"
	fallbackBroadcast = "Difusión sin nombre"
	fallbackStatus    = "Estado sin nombre"
)

// IsFallbackName indica si el texto es una etiqueta genérica generada por la app.
func IsFallbackName(name string) bool {
	switch name {
	case fallbackContact, fallbackGroup, fallbackChannel, fallbackBroadcast, fallbackStatus:
		return true
	}
	return false
}

// KindForJID clasifica los chats por servidor para no confundir canales ni difusiones con contactos directos.
func KindForJID(jid types.JID) string {
	switch jid.Server {
	case types.GroupServer:
		return "group"
	case types.NewsletterServer:
		return "channel"
	case types.BroadcastServer:
		if jid.User == types.StatusBroadcastJID.User {
			return "status"
		}
		return "broadcast"
	default:
		return "direct"
	}
}

// FallbackName nunca presenta identificadores técnicos como nombres.
func FallbackName(jid types.JID) string {
	switch jid.Server {
	case types.GroupServer:
		return fallbackGroup
	case types.NewsletterServer:
		return fallbackChannel
	case types.BroadcastServer:
		if jid.User == types.StatusBroadcastJID.User {
			return fallbackStatus
		}
		return fallbackBroadcast
	case types.DefaultUserServer:
		if jid.User == "0" {
			return OfficialChatName
		}
		if jid.User != "" && strings.Trim(jid.User, "0123456789") == "" {
			raw := "+" + jid.User
			if n, err := phonenumbers.Parse(raw, ""); err == nil {
				return phonenumbers.Format(n, phonenumbers.INTERNATIONAL)
			}
			return raw
		}
	}
	return fallbackContact
}
