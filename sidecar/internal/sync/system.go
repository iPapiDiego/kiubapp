package sync

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"time"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/store"
)

func (e *Engine) personLabel(jid types.JID) string {
	if jid.IsEmpty() {
		return "Una persona"
	}
	if own := e.ownJID(); !own.IsEmpty() && e.sameActor(jid, own) {
		return "Tú"
	}
	if e.Name != nil {
		if n := store.PublicName(e.Name(jid)); n != "" {
			return n
		}
	}
	if label := e.FallbackName(jid); label != "" && !store.IsFallbackName(label) {
		return label
	}
	return "Una persona"
}

// systemRow guarda un aviso de grupo con un id estable derivado de idKey, sin la hora.
func (e *Engine) systemRow(chat types.JID, at time.Time, idKey, text string) {
	jid := chat.ToNonAD().String()
	if _, err := e.Store.Get(jid); err != nil {
		return
	}
	ts := at.Unix()
	if at.IsZero() {
		ts = 0
	}
	digest := sha256.Sum256([]byte(jid + "\x00" + idKey))
	id := "sys-" + hex.EncodeToString(digest[:16])
	if _, err := e.Store.GetMessage(jid, id); err == nil {
		return
	}
	m := store.Message{ID: id, ChatJID: jid, Timestamp: ts, Kind: "system", Text: &text, Reactions: []store.Reaction{}}
	result, err := e.Store.PutHistoryBatch([]store.HistoryItem{{Message: m}})
	if err == nil {
		if out, ok := result.Latest[jid]; ok {
			e.emitMessage(out, false)
		}
	}
}

func (e *Engine) isOwnActor(jid types.JID) bool {
	own := e.ownJID()
	return !own.IsEmpty() && !jid.IsEmpty() && e.sameActor(jid, own)
}

func (e *Engine) groupSystem(v *events.GroupInfo) {
	jid := v.JID.ToNonAD()
	if jid.IsEmpty() {
		return
	}
	if _, err := e.Store.Get(jid.String()); err != nil {
		return
	}
	var actor types.JID
	if v.Sender != nil {
		actor = *v.Sender
	}
	if actor.IsEmpty() && v.SenderPN != nil {
		actor = *v.SenderPN
	}
	actorOwn := e.isOwnActor(actor)
	name := e.personLabel(actor)
	add := func(key, text string) {
		idKey := fmt.Sprintf("%s/%s/%d", actor.String(), key, v.Timestamp.Unix())
		e.systemRow(jid, v.Timestamp, idKey, text)
	}
	if v.Name != nil {
		sentence := fmt.Sprintf("%s cambió el nombre del grupo a %s", name, store.CleanName(v.Name.Name))
		if actorOwn {
			sentence = fmt.Sprintf("Cambiaste el nombre del grupo a %s", store.CleanName(v.Name.Name))
		}
		add("name/"+v.Name.Name, sentence)
	}
	if v.Topic != nil {
		sentence := fmt.Sprintf("%s cambió la descripción del grupo", name)
		if actorOwn {
			sentence = "Cambiaste la descripción del grupo"
		}
		add("topic/"+v.Topic.TopicID+"/"+v.Topic.Topic, sentence)
	}
	if v.Locked != nil {
		s := "todos pueden editar la información"
		if v.Locked.IsLocked {
			s = "solo los administradores pueden editar la información"
		}
		sentence := fmt.Sprintf("%s cambió los ajustes: %s", name, s)
		if actorOwn {
			sentence = "Cambiaste los ajustes: " + s
		}
		add(fmt.Sprintf("locked/%t", v.Locked.IsLocked), sentence)
	}
	if v.Announce != nil {
		s := "todos pueden enviar mensajes"
		if v.Announce.IsAnnounce {
			s = "solo los administradores pueden enviar mensajes"
		}
		sentence := fmt.Sprintf("%s cambió los ajustes: %s", name, s)
		if actorOwn {
			sentence = "Cambiaste los ajustes: " + s
		}
		add(fmt.Sprintf("announce/%t", v.Announce.IsAnnounce), sentence)
	}
	if v.Ephemeral != nil {
		verb := "desactivó"
		if v.Ephemeral.IsEphemeral {
			verb = "activó"
		}
		sentence := fmt.Sprintf("%s %s los mensajes temporales", name, verb)
		if actorOwn {
			if v.Ephemeral.IsEphemeral {
				sentence = "Activaste los mensajes temporales"
			} else {
				sentence = "Desactivaste los mensajes temporales"
			}
		}
		add(fmt.Sprintf("ephemeral/%t/%d", v.Ephemeral.IsEphemeral, v.Ephemeral.DisappearingTimer), sentence)
	}
	for _, target := range v.Join {
		person := e.personLabel(target)
		targetOwn := e.isOwnActor(target)
		selfJoin := e.sameActor(actor, target) || actorOwn && targetOwn
		sentence := fmt.Sprintf("%s añadió a %s", name, person)
		switch {
		case v.JoinReason == "invite":
			if targetOwn {
				sentence = "Te uniste al grupo mediante un enlace"
			} else {
				sentence = person + " se unió mediante un enlace"
			}
		case selfJoin:
			if targetOwn {
				sentence = "Te uniste al grupo"
			} else {
				sentence = person + " se unió al grupo"
			}
		case actorOwn:
			sentence = "Añadiste a " + person
		case targetOwn:
			sentence = name + " te añadió"
		}
		add("join/"+target.String()+"/"+v.JoinReason, sentence)
	}
	for _, target := range v.Leave {
		person := e.personLabel(target)
		targetOwn := e.isOwnActor(target)
		selfLeave := e.sameActor(actor, target) || actorOwn && targetOwn
		sentence := fmt.Sprintf("%s eliminó a %s del grupo", name, person)
		switch {
		case selfLeave:
			if targetOwn {
				sentence = "Saliste del grupo"
			} else {
				sentence = person + " salió del grupo"
			}
		case actorOwn:
			sentence = "Eliminaste a " + person + " del grupo"
		case targetOwn:
			sentence = name + " te eliminó del grupo"
		}
		add("leave/"+target.String(), sentence)
	}
	for _, target := range v.Promote {
		person := e.personLabel(target)
		targetOwn := e.isOwnActor(target)
		var sentence string
		switch {
		case actorOwn && targetOwn:
			sentence = "Te nombraste administrador"
		case actorOwn:
			sentence = "Nombraste administrador a " + person
		case targetOwn:
			sentence = name + " te nombró administrador"
		default:
			sentence = fmt.Sprintf("%s nombró administrador a %s", name, person)
		}
		add("promote/"+target.String(), sentence)
	}
	for _, target := range v.Demote {
		person := e.personLabel(target)
		targetOwn := e.isOwnActor(target)
		var sentence string
		switch {
		case targetOwn:
			sentence = "Ya no eres administrador"
		case actorOwn:
			sentence = "Quitaste el cargo de administrador a " + person
		default:
			sentence = fmt.Sprintf("%s quitó el cargo de administrador a %s", name, person)
		}
		add("demote/"+target.String(), sentence)
	}
}

func (e *Engine) joinedSystem(v *events.JoinedGroup) {
	var actor types.JID
	if v.Sender != nil {
		actor = *v.Sender
	}
	if actor.IsEmpty() && v.SenderPN != nil {
		actor = *v.SenderPN
	}
	text := e.personLabel(actor) + " te añadió al grupo"
	if v.Reason == "invite" {
		text = "Te uniste al grupo mediante un enlace"
	} else if e.isOwnActor(actor) {
		text = "Te uniste al grupo"
	}
	key := strings.Join([]string{"joined", actor.String(), v.Reason, string(v.CreateKey), v.ParticipantVersionID}, "/")
	e.systemRow(v.JID, e.controlNow(), key, text)
}
