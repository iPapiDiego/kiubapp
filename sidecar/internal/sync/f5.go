package sync

import (
	"fmt"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"time"
	"whatsapp-app/sidecar/internal/store"
)

func (e *Engine) display(jid types.JID) string {
	if e.Name != nil {
		if n := store.CleanName(e.Name(jid)); n != "" {
			return n
		}
	}
	return e.FallbackName(jid)
}

// statusMessage retiene únicamente estados con menos de 24 horas.
func (e *Engine) statusMessage(info types.MessageInfo, m *waE2E.Message, viewed, skipMedia bool) {
	if m == nil || info.Sender.IsEmpty() || info.ID == "" {
		return
	}
	sender := e.Canonical(info.Sender)
	mapped := e.mapMessage(info, m)
	if mapped.Kind != "text" && mapped.Kind != "image" && mapped.Kind != "video" {
		return
	}
	item := store.StatusItem{ID: info.ID, Kind: mapped.Kind, Text: mapped.Text, Timestamp: info.Timestamp.Unix(), Viewed: viewed, Media: mapped.Media}
	if mapped.Caption != nil {
		item.Text = mapped.Caption
	}
	if x := m.GetExtendedTextMessage(); x != nil && x.BackgroundArgb != nil {
		v := fmt.Sprintf("#%06x", x.GetBackgroundArgb()&0xffffff)
		item.Background = &v
	}
	var source []byte
	if mapped.Media != nil && !skipMedia {
		source, _ = proto.Marshal(m)
	}
	if e.Store.PutStatus(sender.String(), e.display(sender), item, source, time.Now()) == nil {
		e.Emit("status_update", map[string]any{})
	}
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
	call := store.Call{ID: meta.CallID, CallerJID: meta.From.ToNonAD().String(), ChatJID: jid.String(), Name: e.display(jid), Direction: "missed", Kind: kind, Timestamp: meta.Timestamp.Unix()}
	if e.Store.PutCall(call) == nil {
		e.Emit("call_incoming", map[string]any{"chat_jid": call.ChatJID, "name": call.Name, "kind": kind})
	}
}
func (e *Engine) appCall(v *events.AppState) {
	if v.SyncActionValue == nil || v.GetCallLogAction() == nil {
		return
	}
	r := v.GetCallLogAction().GetCallLogRecord()
	if r == nil || r.GetCallID() == "" {
		return
	}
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
	jid, err := types.ParseJID(raw)
	if err != nil || jid.IsEmpty() {
		return
	}
	jid = e.Canonical(jid)
	direction := "out"
	if r.GetIsIncoming() {
		direction = "in"
		if r.GetCallResult() == waSyncAction.CallLogRecord_MISSED {
			direction = "missed"
		}
	}
	kind := "voice"
	if r.GetIsVideo() {
		kind = "video"
	}
	var duration *int64
	if r.Duration != nil {
		v := r.GetDuration()
		duration = &v
	}
	c := store.Call{ID: r.GetCallID(), ChatJID: jid.String(), Name: e.display(jid), Direction: direction, Kind: kind, Timestamp: r.GetStartTime(), Duration: duration}
	_ = e.Store.PutCall(c)
}
