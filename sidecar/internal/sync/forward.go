package sync

import (
	"strings"
	"unicode"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/store"
)

// forwardScore devuelve 0 si no llegó reenviado; un reenviado sin contador vale 1.
func forwardScore(ctx *waE2E.ContextInfo) uint32 {
	if !ctx.GetIsForwarded() {
		return 0
	}
	return max(ctx.GetForwardingScore(), 1)
}

// viewOnceMedia detecta la marca de ver una vez puesta dentro del propio archivo.
func viewOnceMedia(m *waE2E.Message) bool {
	return m.GetImageMessage().GetViewOnce() || m.GetVideoMessage().GetViewOnce() || m.GetAudioMessage().GetViewOnce()
}

// quotedGroup conserva el grupo de una cita hecha desde otro chat.
func quotedGroup(raw, chat string) string {
	jid, err := types.ParseJID(raw)
	if err != nil || jid.Server != types.GroupServer || jid.String() == chat {
		return ""
	}
	return jid.String()
}

// ForwardLink devuelve el trozo del texto que originó la tarjeta, para reenviarla
// tal cual sin visitar la dirección. Vacío si el texto ya no la contiene.
func ForwardLink(text string, link *store.LinkPreview) string {
	if link == nil {
		return ""
	}
	tokens := strings.FieldsFunc(text, func(r rune) bool {
		return unicode.IsSpace(r) || strings.ContainsRune("<>\"'`", r)
	})
	for _, token := range tokens {
		token = strings.TrimLeft(token, "([*_~")
		for _, candidate := range []string{token, strings.TrimRight(token, ".,;:!?)]*_~")} {
			if target, _, ok := safeLink(candidate); ok && target == link.URL {
				return candidate
			}
		}
	}
	return ""
}
