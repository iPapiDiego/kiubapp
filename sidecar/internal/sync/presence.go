package sync

import (
	"time"

	"go.mau.fi/whatsmeow/types"
)

type presenceState struct {
	typing     bool
	online     *bool
	timer      *time.Timer
	generation uint64
}

// setPresence fusiona actualizaciones parciales y renueva el plazo de escritura.
func (e *Engine) setPresence(jid string, typing, online *bool) {
	if jid == "" {
		return
	}
	if parsed, err := types.ParseJID(jid); err == nil {
		switch parsed.Server {
		case types.NewsletterServer, types.BroadcastServer:
			return
		case types.GroupServer:
			online = nil
		}
	}
	e.presenceMu.Lock()
	defer e.presenceMu.Unlock()
	if e.presence == nil {
		e.presence = map[string]*presenceState{}
	}
	p := e.presence[jid]
	if p == nil {
		p = &presenceState{}
		e.presence[jid] = p
	}
	if online != nil {
		v := *online
		p.online = &v
	}
	if typing != nil {
		p.typing = *typing
		p.generation++
		generation := p.generation
		if p.timer != nil {
			p.timer.Stop()
			p.timer = nil
		}
		if p.typing {
			ttl := e.presenceTTL
			if ttl <= 0 {
				ttl = 10 * time.Second
			}
			p.timer = time.AfterFunc(ttl, func() { e.expireTyping(jid, p, generation) })
		}
	}
	e.emitPresence(jid, p)
}
func (e *Engine) emitPresence(jid string, p *presenceState) {
	online := p.online
	if parsed, err := types.ParseJID(jid); err == nil {
		switch parsed.Server {
		case types.GroupServer, types.NewsletterServer, types.BroadcastServer:
			online = nil
		}
	}
	e.Emit("presence", map[string]any{"jid": jid, "typing": p.typing, "online": online})
}
func (e *Engine) expireTyping(jid string, original *presenceState, generation uint64) {
	e.presenceMu.Lock()
	defer e.presenceMu.Unlock()
	p := e.presence[jid]
	if p == nil || p != original || p.generation != generation || !p.typing {
		return
	}
	p.typing = false
	p.timer = nil
	e.emitPresence(jid, p)
}

// ClearPresence cancela temporizadores al cerrar sesión o salir.
func (e *Engine) ClearPresence() {
	e.presenceMu.Lock()
	defer e.presenceMu.Unlock()
	for _, p := range e.presence {
		if p.timer != nil {
			p.timer.Stop()
		}
	}
	e.presence = nil
}
