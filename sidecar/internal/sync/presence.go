package sync

import (
	"time"

	"go.mau.fi/whatsmeow/types"
)

type presenceState struct {
	typing     bool
	online     *bool
	lastSeen   int64 // 0 = WhatsApp no la informó
	timer      *time.Timer
	generation uint64
}

// setPresence fusiona actualizaciones parciales y renueva el plazo de escritura.
func (e *Engine) setPresence(jid string, typing, online *bool, lastSeen ...time.Time) {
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
		p.lastSeen = 0
		if !v && len(lastSeen) > 0 && !lastSeen[0].IsZero() {
			p.lastSeen = lastSeen[0].Unix()
		}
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
	var lastSeen *int64
	if p.lastSeen > 0 {
		v := p.lastSeen
		lastSeen = &v
	}
	if parsed, err := types.ParseJID(jid); err == nil {
		switch parsed.Server {
		case types.GroupServer, types.NewsletterServer, types.BroadcastServer:
			online, lastSeen = nil, nil
		}
	}
	e.Emit("presence", map[string]any{"jid": jid, "typing": p.typing, "online": online, "last_seen": lastSeen})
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

// ForgetOnline descarta lo que deja de recibirse al pasar a no disponible.
func (e *Engine) ForgetOnline() {
	e.presenceMu.Lock()
	defer e.presenceMu.Unlock()
	for jid, p := range e.presence {
		if p.online != nil {
			p.online, p.lastSeen = nil, 0
			e.emitPresence(jid, p)
		}
	}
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
