package sync

import (
	"strings"
	"time"

	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/store"
)

// maxTypists acota la lista de personas escribiendo que viaja en un evento.
const maxTypists = 20

type typist struct {
	jid        string
	name       string
	timer      *time.Timer
	generation uint64
}

// person une LID y número sin fusionar chats ni escribir en la base.
func (e *Engine) person(jid types.JID) types.JID {
	jid = jid.ToNonAD()
	if jid.Server == types.HiddenUserServer && e.ResolvePN != nil {
		if pn := e.ResolvePN(jid).ToNonAD(); !pn.IsEmpty() {
			return pn
		}
	}
	return jid
}

func (e *Engine) isSelf(person types.JID) bool {
	if e.OwnJID == nil {
		return false
	}
	own := e.OwnJID().ToNonAD()
	if own.IsEmpty() {
		return false
	}
	if person == own || person == e.person(own) {
		return true
	}
	return person.Server == types.HiddenUserServer && e.ResolveLID != nil && e.ResolveLID(own).ToNonAD() == person
}

// setGroupTyping apunta quién escribe en un grupo; cada persona tiene su plazo.
func (e *Engine) setGroupTyping(chat string, sender types.JID, composing bool) {
	person := e.person(sender)
	if e.isSelf(person) {
		return
	}
	id := person.String()
	name := ""
	if composing {
		if e.Name != nil {
			name = store.FirstValidName(e.Name(person), e.Name(sender.ToNonAD()))
		}
		name = store.FirstValidName(name, e.FallbackName(person))
	}
	e.presenceMu.Lock()
	defer e.presenceMu.Unlock()
	if !composing {
		e.dropTypist(chat, id)
		return
	}
	if e.presence == nil {
		e.presence = map[string]*presenceState{}
	}
	p := e.presence[chat]
	if p == nil {
		p = &presenceState{}
		e.presence[chat] = p
	}
	var who *typist
	for _, item := range p.people {
		if item.jid == id {
			who = item
		}
	}
	if who == nil {
		if len(p.people) >= maxTypists {
			return
		}
		who = &typist{jid: id}
		p.people = append(p.people, who)
	}
	who.name = name
	who.generation++
	generation := who.generation
	if who.timer != nil {
		who.timer.Stop()
	}
	ttl := e.presenceTTL
	if ttl <= 0 {
		ttl = 10 * time.Second
	}
	who.timer = time.AfterFunc(ttl, func() { e.expireTypist(chat, who, generation) })
	e.emitPresence(chat, p)
}

// dropTypist quita a una persona; el llamador tiene presenceMu.
func (e *Engine) dropTypist(chat, id string) {
	p := e.presence[chat]
	if p == nil {
		return
	}
	for i, item := range p.people {
		if item.jid != id {
			continue
		}
		if item.timer != nil {
			item.timer.Stop()
		}
		p.people = append(p.people[:i:i], p.people[i+1:]...)
		e.emitPresence(chat, p)
		return
	}
}

func (e *Engine) expireTypist(chat string, who *typist, generation uint64) {
	e.presenceMu.Lock()
	defer e.presenceMu.Unlock()
	p := e.presence[chat]
	if p == nil || who.generation != generation {
		return
	}
	for _, item := range p.people {
		if item == who {
			e.dropTypist(chat, who.jid)
			return
		}
	}
}

// stopTypist retira a quien acaba de mandar su mensaje al grupo.
func (e *Engine) stopTypist(chat string, sender types.JID) {
	person := e.person(sender)
	e.presenceMu.Lock()
	defer e.presenceMu.Unlock()
	e.dropTypist(chat, person.String())
}

// RefreshSenderNames sustituye, solo en la respuesta, los nombres de respaldo
// de mensajes de grupo antiguos cuando el contacto ya se conoce.
func (e *Engine) RefreshSenderNames(messages []store.Message) {
	known := map[string]string{}
	for i := range messages {
		m := &messages[i]
		e.refreshQuotedName(m)
		if m.FromMe || !strings.HasSuffix(m.ChatJID, "@"+types.GroupServer) || !weakName(m.SenderName) {
			continue
		}
		name, seen := known[m.SenderJID]
		if !seen {
			if jid, err := types.ParseJID(m.SenderJID); err == nil && !jid.IsEmpty() {
				if e.Name != nil {
					name = store.CleanName(e.Name(jid.ToNonAD()))
				}
				if name == "" {
					name = e.FallbackName(jid.ToNonAD())
				}
				if store.IsFallbackName(name) {
					name = ""
				}
			}
			known[m.SenderJID] = name
		}
		if name != "" {
			m.SenderName = name
		} else if m.SenderName != "" && store.PublicName(m.SenderName) == "" {
			m.SenderName = store.FallbackName(types.JID{})
		}
	}
}

// weakName indica un nombre ausente, genérico o que solo es un número.
func weakName(name string) bool {
	name = store.CleanName(name)
	if store.PublicName(name) == "" || store.IsFallbackName(name) {
		return true
	}
	return strings.HasPrefix(name, "+") && strings.Trim(name, "+0123456789 -()") == ""
}
