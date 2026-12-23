package sync

import (
	"time"

	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/store"
)

// callFreshness es la edad a partir de la cual una oferta ya no suena: llega de
// una reconexión y la llamada ha terminado.
const callFreshness = time.Minute

// callRecency es la antigüedad máxima con la que un registro aún puede crear chat.
const callRecency = 24 * time.Hour

// callChanged publica la fila del chat y avisa a la conversación abierta. Solo una
// llamada nueva (create) abre un chat: un registro antiguo no resucita uno borrado.
func (e *Engine) callChanged(jid types.JID, create bool) {
	if _, err := e.Store.Get(jid.String()); err == nil || create {
		e.update(jid, func(*store.Chat) {})
	}
	e.Emit("call_log", map[string]any{"chat_jid": jid.String()})
}

func (e *Engine) callOffer(meta types.BasicCallMeta, video bool) {
	if meta.CallID == "" {
		return
	}
	jid := meta.From.ToNonAD()
	if !meta.GroupJID.IsEmpty() {
		jid = meta.GroupJID.ToNonAD()
	}
	jid = e.Canonical(jid)
	kind := "voice"
	if video {
		kind = "video"
	}
	chat, _ := e.Store.Get(jid.String())
	name := store.FirstValidName(chat.Name, e.display(jid))
	call := store.Call{ID: meta.CallID, CallerJID: meta.From.ToNonAD().String(), ChatJID: jid.String(), Name: name, Direction: "missed", Kind: kind, Timestamp: meta.Timestamp.Unix()}
	// CallOffer y CallOfferNotice de la misma llamada solo avisan una vez.
	if inserted, err := e.Store.PutOffer(call); err != nil || !inserted {
		return
	}
	e.callChanged(jid, true)
	if e.Now != nil && e.Now().Sub(meta.Timestamp) > callFreshness {
		return
	}
	muted := false
	if current, err := e.Store.Get(jid.String()); err == nil {
		muted = current.Muted
	}
	e.Emit("call_incoming", map[string]any{"call_id": call.ID, "chat_jid": call.ChatJID, "name": call.Name, "kind": kind, "muted": muted})
}

// ownCall indica si la acción es de esta cuenta. En una llamada de grupo, que otro
// participante conteste o rechace no termina la nuestra.
func (e *Engine) ownCall(meta types.BasicCallMeta) bool {
	if meta.GroupJID.IsEmpty() {
		return true
	}
	return e.OwnJID != nil && !meta.From.IsEmpty() && e.Canonical(meta.From) == e.OwnJID().ToNonAD()
}

// callEnded cierra el aviso de una llamada conocida; answered evita que quede
// perdida. missed pide el aviso de «Llamada perdida».
func (e *Engine) callEnded(meta types.BasicCallMeta, reason string, answered bool) {
	call, err := e.Store.GetCall(meta.CallID)
	if err != nil {
		return
	}
	jid, jidErr := types.ParseJID(call.ChatJID)
	if answered {
		if changed, err := e.Store.MarkAnswered(call.ID); err == nil && changed && jidErr == nil {
			e.callChanged(jid, false)
		}
	}
	muted := false
	if chat, err := e.Store.Get(call.ChatJID); err == nil {
		muted = chat.Muted
	}
	missed := !answered && call.Direction == "missed"
	e.Emit("call_ended", map[string]any{"call_id": call.ID, "chat_jid": call.ChatJID, "reason": reason, "name": call.Name, "kind": call.Kind, "muted": muted, "missed": missed})
}

// CallRejected registra el rechazo hecho desde esta app: ya no cuenta como perdida.
func (e *Engine) CallRejected(id string) {
	e.callEnded(types.BasicCallMeta{CallID: id}, "rejected", true)
}

// handleCall atiende el final de una llamada; las ofertas van por callOffer.
func (e *Engine) handleCall(event any) {
	switch v := event.(type) {
	case *events.CallTerminate:
		switch v.Reason {
		case "accepted_elsewhere":
			e.callEnded(v.BasicCallMeta, "accepted_elsewhere", true)
		case "rejected_elsewhere":
			e.callEnded(v.BasicCallMeta, "rejected", true)
		default:
			e.callEnded(v.BasicCallMeta, "terminated", false)
		}
	case *events.CallAccept:
		if e.ownCall(v.BasicCallMeta) {
			e.callEnded(v.BasicCallMeta, "accepted_elsewhere", true)
		}
	case *events.CallReject:
		if e.ownCall(v.BasicCallMeta) {
			e.callEnded(v.BasicCallMeta, "rejected", true)
		}
	}
}

// callRecordPeer elige el chat de un registro: el grupo, quien llamó o a quién.
func (e *Engine) callRecordPeer(r *waSyncAction.CallLogRecord) (types.JID, error) {
	raw := r.GetGroupJID()
	if raw == "" {
		raw = r.GetCallCreatorJID()
		if !r.GetIsIncoming() {
			var own types.JID
			if e.OwnJID != nil {
				own = e.OwnJID().ToNonAD()
			}
			for _, p := range r.GetParticipants() {
				candidate, err := types.ParseJID(p.GetUserJID())
				if err == nil && !candidate.IsEmpty() && candidate.ToNonAD() != own {
					raw = p.GetUserJID()
					break
				}
			}
		}
	}
	return types.ParseJID(raw)
}

// appCall guarda el registro de llamada sincronizado, el más completo que llega.
func (e *Engine) appCall(v *events.AppState) {
	if v.SyncActionValue == nil || v.GetCallLogAction() == nil {
		return
	}
	r := v.GetCallLogAction().GetCallLogRecord()
	if r == nil || r.GetCallID() == "" {
		return
	}
	jid, err := e.callRecordPeer(r)
	if err != nil || jid.IsEmpty() {
		return
	}
	jid = e.Canonical(jid)
	direction := "out"
	if r.GetIsIncoming() {
		direction = "in"
		if result := r.GetCallResult(); result == waSyncAction.CallLogRecord_MISSED || result == waSyncAction.CallLogRecord_CANCELLED {
			direction = "missed"
		}
	}
	kind := "voice"
	if r.GetIsVideo() {
		kind = "video"
	}
	var duration *int64
	if r.Duration != nil {
		value := r.GetDuration()
		duration = &value
	}
	start, duration := store.CallSeconds(r.GetStartTime(), duration)
	known, knownErr := e.Store.GetCall(r.GetCallID())
	if start <= 0 && knownErr == nil {
		start = known.Timestamp
	}
	c := store.Call{ID: r.GetCallID(), ChatJID: jid.String(), Name: e.display(jid), Direction: direction, Kind: kind, Timestamp: start, Duration: duration}
	changed, err := e.Store.LogCall(c)
	if err != nil || !changed {
		return
	}
	e.callChanged(jid, e.Now == nil || e.Now().Sub(time.Unix(start, 0)) <= callRecency)
	if knownErr == nil && r.GetCallResult() != waSyncAction.CallLogRecord_ONGOING {
		e.Emit("call_ended", map[string]any{"call_id": c.ID, "chat_jid": c.ChatJID, "reason": "logged", "missed": direction == "missed"})
	}
}
