package sync

import (
	"go.mau.fi/whatsmeow/proto/waE2E"
)

// preview devuelve el texto o etiqueta del mensaje usando el clasificador único.
func preview(m *waE2E.Message) string {
	return classifyMessage(m).Preview
}

// isControlMessage detecta mensajes sin contenido que no deben actualizar la lista.
func isControlMessage(m *waE2E.Message) bool {
	return classifyMessage(m).Ignored
}
