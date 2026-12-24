package waclient

import (
	"errors"
	"sync"

	"whatsapp-app/sidecar/internal/store"
)

const (
	// frequentScore es el contador desde el que WhatsApp dice «Reenviado muchas
	// veces»; lo que ya lo alcanzó solo va a un chat por envío.
	frequentScore = 5
	// maxForwardSends es el tope de envíos (mensajes × chats) por confirmación.
	maxForwardSends = 30
)

var (
	errForwardLimit = errors.New("frequently forwarded messages go to one chat at a time")
	errForwardCap   = errors.New("too many sends in one forward")
	errForwardCut   = errors.New("forward was cut by a disconnection")
)

// forwardBatch es lo que ya salió con una confirmación.
type forwardBatch struct {
	sends    map[string]bool
	frequent map[string]string
	cut      bool
}

var forwardBatches = struct {
	sync.Mutex
	m map[string]*forwardBatch
}{m: map[string]*forwardBatch{}}

func forwardLimit(m store.Message) int {
	if m.Forwarded >= frequentScore {
		return 1
	}
	return 5
}

// claimForward reserva un envío del lote: rechaza pasar del tope, un segundo
// destino para lo muy reenviado y todo lo que quede de un lote cortado.
func claimForward(m store.Message, batch, chat string) error {
	frequent := forwardLimit(m) == 1
	if batch == "" {
		if frequent {
			return errForwardLimit
		}
		return nil
	}
	forwardBatches.Lock()
	defer forwardBatches.Unlock()
	b := forwardBatches.m[batch]
	if b == nil {
		if len(forwardBatches.m) >= 64 {
			clear(forwardBatches.m)
		}
		b = &forwardBatch{sends: map[string]bool{}, frequent: map[string]string{}}
		forwardBatches.m[batch] = b
	}
	if b.cut {
		return errForwardCut
	}
	if first, ok := b.frequent[m.ID]; frequent && ok && first != chat {
		return errForwardLimit
	}
	key := m.ID + "\x00" + chat
	if !b.sends[key] && len(b.sends) >= maxForwardSends {
		return errForwardCap
	}
	b.sends[key] = true
	if frequent {
		b.frequent[m.ID] = chat
	}
	return nil
}

// cutForwardBatches invalida los lotes empezados: al volver la conexión no sale
// nada de lo que quedaba pendiente.
func cutForwardBatches() {
	forwardBatches.Lock()
	defer forwardBatches.Unlock()
	for _, b := range forwardBatches.m {
		b.cut = true
	}
}
