package sync

import (
	"sync"
	"time"
)

type verificationKey struct {
	chat, id string
	finish   func(bool)
}

// lockControls impide publicar originales mientras se verifica un borrado.
func (e *Engine) lockControls() { e.lockControlsFor("", "") }

func (e *Engine) lockControlsFor(chat, id string) {
	for {
		e.controlMu.Lock()
		e.verificationMu.Lock()
		var wait chan struct{}
		for ch, key := range e.verifications {
			if chat == "" || (key.chat == chat && (id == "" || key.id == id)) {
				wait = ch
				break
			}
		}
		e.verificationMu.Unlock()
		if wait == nil {
			return
		}
		e.controlMu.Unlock()
		<-wait
	}
}

// beginVerification devuelve una función de finalización segura ante retrasos.
func (e *Engine) beginVerification(chat, id string, apply func(bool)) func(bool) {
	ch := make(chan struct{})
	var once sync.Once
	finish := func(allowed bool) {
		once.Do(func() {
			apply(allowed)
			e.verificationMu.Lock()
			delete(e.verifications, ch)
			close(ch)
			e.verificationMu.Unlock()
		})
	}
	e.verificationMu.Lock()
	if e.verifications == nil {
		e.verifications = make(map[chan struct{}]verificationKey)
	}
	e.verifications[ch] = verificationKey{chat: chat, id: id, finish: finish}
	e.verificationMu.Unlock()
	time.AfterFunc(6*time.Second, func() { finish(false) })
	return finish
}

// waitHistoryControl conserva la barrera al procesar controles y originales en un bloque.
func (e *Engine) waitHistoryControl(chat, id string) {
	e.verificationMu.Lock()
	pending := false
	for _, key := range e.verifications {
		if key.chat == chat && key.id == id {
			pending = true
			break
		}
	}
	e.verificationMu.Unlock()
	if !pending {
		return
	}
	e.controlMu.Unlock()
	e.lockControlsFor(chat, id)
}

// CancelVerifications resuelve como denegadas las comprobaciones pendientes.
func (e *Engine) CancelVerifications() { e.cancelVerifications() }

func (e *Engine) cancelVerifications() {
	e.verificationMu.Lock()
	pending := make([]func(bool), 0, len(e.verifications))
	for _, v := range e.verifications {
		pending = append(pending, v.finish)
	}
	e.verificationMu.Unlock()
	for _, finish := range pending {
		finish(false)
	}
}
