package sync

import (
	"math"
	"time"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/store"
)

func (e *Engine) historyLegacy(v *events.HistorySync) {
	if v.Data == nil {
		return
	}
	e.historyMu.Lock()
	defer e.historyMu.Unlock()
	typ := v.Data.GetSyncType()
	if typ == waHistorySync.HistorySync_FULL && !e.historyStarted {
		e.historyStarted = true
		e.historyFailed = false
	}
	successful := true
	conversations := v.Data.GetConversations()
	initial := typ == waHistorySync.HistorySync_FULL || typ == waHistorySync.HistorySync_RECENT || typ == waHistorySync.HistorySync_INITIAL_BOOTSTRAP
	if initial && len(conversations) > 0 {
		_ = e.Store.SetHistoryState("partial")
	}
	for _, web := range v.Data.GetStatusV3Messages() {
		sender, err := types.ParseJID(web.GetParticipant())
		if (err != nil || sender.IsEmpty()) && web.GetKey().GetFromMe() && e.OwnJID != nil {
			sender = e.OwnJID()
			err = nil
		}
		if err != nil || sender.IsEmpty() {
			continue
		}
		info := types.MessageInfo{MessageSource: types.MessageSource{Chat: types.StatusBroadcastJID, Sender: sender, IsFromMe: web.GetKey().GetFromMe()}, ID: web.GetKey().GetID(), Timestamp: time.Unix(int64(web.GetMessageTimestamp()), 0)}
		e.statusMessage(info, web.GetMessage(), web.GetStatusAlreadyViewed(), false)
	}
	for _, h := range v.Data.GetConversations() {
		jid, err := types.ParseJID(h.GetID())
		if err != nil || jid.IsEmpty() || jid == types.StatusBroadcastJID {
			continue
		}
		jid = e.Canonical(jid)
		for _, hm := range h.GetMessages() {
			web := hm.GetMessage()
			if web == nil || web.GetMessage() == nil {
				continue
			}
			key := web.GetKey()
			sender := jid
			if key.GetFromMe() && e.OwnJID != nil {
				if own := e.OwnJID(); !own.IsEmpty() {
					sender = own
				}
			}
			if raw := web.GetParticipant(); raw != "" {
				if parsed, err := types.ParseJID(raw); err == nil {
					sender = parsed
				}
			}
			if !e.persistMessage(types.MessageInfo{MessageSource: types.MessageSource{Chat: jid, Sender: sender, IsFromMe: key.GetFromMe(), IsGroup: jid.Server == types.GroupServer}, ID: key.GetID(), Timestamp: time.Unix(int64(web.GetMessageTimestamp()), 0)}, web.GetMessage()) {
				successful = false
			}
			if web.Starred != nil {
				if msg, err := e.Store.GetMessage(jid.String(), key.GetID()); err == nil && msg.Starred != web.GetStarred() {
					msg.Starred = web.GetStarred()
					if e.Store.PutMessage(msg) == nil {
						e.Emit("message_upsert", map[string]any{"message": msg})
					}
				}
			}
		}
		current, _ := e.Store.Get(jid.String())
		candidate := historyLast(h, current.Last, e.deletedIn(jid))
		if candidate != nil {
			if stored, err := e.Store.GetMessage(jid.String(), candidate.ID); err == nil {
				candidate.Preview = previewStored(stored, candidate.Preview)
				store.ApplyLastMetadata(candidate, stored, jid.Server == types.GroupServer)
			}
		}
		newest := historyNewest(h)
		if !e.update(jid, func(c *store.Chat) {
			var resolved string
			if e.Name != nil {
				resolved = e.Name(jid)
			}
			name := store.FirstValidName(resolved, h.GetName(), h.GetDisplayName())
			if name != "" {
				c.Name = name
			}
			// La actividad local (mensaje en vivo o lectura) es más reciente:
			// no restaurar contadores ni ajustes viejos del historial.
			localNewer := c.LocalActivity > 0 && c.LocalActivity >= newest
			if !localNewer {
				if h.UnreadCount != nil {
					c.Unread = int(h.GetUnreadCount())
				}
				if h.Archived != nil {
					c.Archived = h.GetArchived()
				}
				if h.Pinned != nil {
					c.Pinned = h.GetPinned() > 0
				}
				if h.MuteEndTime != nil {
					end := int64(min(h.GetMuteEndTime(), math.MaxInt64))
					c.SetMute(end > time.Now().Unix(), end)
				}
			}
			if candidate != nil && (c.Last == nil || candidate.Timestamp > c.Last.Timestamp) {
				store.KeepStatus(candidate, c.Last)
				c.Last = candidate
			}
		}) {
			successful = false
		}
	}
	if typ == waHistorySync.HistorySync_FULL && !successful {
		e.historyFailed = true
	}
	if typ == waHistorySync.HistorySync_FULL && v.Data.GetProgress() == 100 && !e.historyFailed {
		_ = e.Store.SetHistoryState("complete")
	}
	if typ == waHistorySync.HistorySync_FULL && v.Data.GetProgress() == 100 {
		e.historyStarted = false
	}
	p := v.Data.GetProgress()
	if p > 100 {
		p = 100
	}
	e.Emit("sync_progress", map[string]any{"percent": p})
}
