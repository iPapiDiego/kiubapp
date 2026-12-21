package store

import (
	"github.com/nyaruka/phonenumbers"
	"go.mau.fi/whatsmeow/types"
	"strings"
)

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
