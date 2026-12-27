// Package sync transforma eventos de whatsmeow en resúmenes persistentes.
package sync

import (
	"math"
	stdsync "sync"
	"time"

	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/store"
)

type Engine struct {
	Store            *store.Store
	Emit             func(string, any)
	Name             func(types.JID) string
	ResolvePN        func(types.JID) types.JID
	ResolveLID       func(types.JID) types.JID
	OwnJID           func() types.JID
	VerifyGroupAdmin func(types.MessageInfo, func(bool))
	// Removed borra los archivos en caché de un mensaje eliminado «para mí».
	Removed func(chat, id string)
	voteDecryptor
	presenceMu     stdsync.Mutex
	presence       map[string]*presenceState
	presenceTTL    time.Duration
	historyMu      stdsync.Mutex
	historyFailed  bool
	historyStarted bool
	FetchGroup     func(types.JID) (*types.GroupInfo, error)
	// Now fecha las ofertas de llamada; sin reloj no se descartan por antiguas.
	Now          func() time.Time
	onDemandMu   stdsync.Mutex
	onDemand     map[string]chan struct{}
	progressMu   stdsync.Mutex
	progress     historyProgress
	stallTimer   *time.Timer
	stallGen     int
	historyStall time.Duration
}

func (e *Engine) update(jid types.JID, f func(*store.Chat)) bool {
	if jid.IsEmpty() || jid == types.StatusBroadcastJID {
		return false
	}
	jid = e.Canonical(jid)
	fallback := e.FallbackName(jid)
	c, err := e.Store.Update(jid.String(), func(c *store.Chat) {
		current := store.CleanName(c.Name)
		if current == "" || c.Name == c.JID || store.IsFallbackName(current) {
			c.Name = fallback
		} else {
			c.Name = current
		}
		f(c)
		if jid.User == "0" && jid.Server == types.DefaultUserServer {
			c.Name = store.OfficialChatName
		}
	})
	if err == nil {
		e.Emit("chat_upsert", map[string]any{"chat": c})
		return true
	}
	return false
}
func status(s string) *string { return &s }

// ResetAccount drops in-memory synchronization state after account removal.
func (e *Engine) ResetAccount() {
	e.ClearPresence()
	e.historyMu.Lock()
	e.historyFailed = false
	e.historyStarted = false
	e.historyMu.Unlock()
	e.stopHistoryProgress()
	e.onDemandMu.Lock()
	e.onDemand = nil
	e.onDemandMu.Unlock()
}

func (e *Engine) Handle(event any) {
	switch v := event.(type) {
	case *events.AppState:
		e.appCall(v)
		if len(v.Index) > 0 && v.Index[0] == appstate.IndexFavorites && v.SyncActionValue != nil && v.GetFavoritesAction() != nil {
			e.favorites(v)
		}
	case *events.CallOffer:
		video := false
		if v.Data != nil {
			_, video = v.Data.GetOptionalChildByTag("video")
		}
		e.callOffer(v.BasicCallMeta, video)
	case *events.CallOfferNotice:
		e.callOffer(v.BasicCallMeta, v.Media == "video")
	case *events.CallTerminate, *events.CallAccept, *events.CallReject:
		e.handleCall(v)
	case *events.PushNameSetting, *events.Picture:
		e.Emit("profile_update", map[string]any{})
	case *events.NewsletterJoin:
		if !v.ID.IsEmpty() && v.ID.Server == types.NewsletterServer {
			e.update(v.ID, func(c *store.Chat) {
				if name := store.CleanName(v.ThreadMeta.Name.Text); name != "" {
					c.Name = name
				}
			})
		}
	case *events.HistorySync:
		e.HistoryBlock(v)
	case *events.Message:
		e.message(v)
	case *events.UndecryptableMessage:
		e.viewOnceUnavailable(v)
	case *events.Receipt:
		e.receipt(v)
	case *events.Pin:
		if v.Action != nil {
			e.update(v.JID, func(c *store.Chat) { c.Pinned = v.Action.GetPinned() })
		}
	case *events.Archive:
		if v.Action != nil {
			e.update(v.JID, func(c *store.Chat) { c.Archived = v.Action.GetArchived() })
		}
	case *events.Mute:
		if v.Action != nil {
			// El fin llega en milisegundos; -1 significa siempre.
			end := v.Action.GetMuteEndTimestamp()
			e.update(v.JID, func(c *store.Chat) { c.SetMute(v.Action.GetMuted(), end/1000) })
		}
	case *events.MarkChatAsRead:
		if v.Action != nil {
			e.update(v.JID, func(c *store.Chat) {
				c.LocalActivity = time.Now().Unix()
				if v.Action.GetRead() {
					c.Unread = 0
				} else if c.Unread == 0 {
					c.Unread = 1
				}
			})
		}
	case *events.Star:
		if v.Action != nil {
			jid := e.Canonical(v.ChatJID)
			if m, err := e.Store.GetMessage(jid.String(), v.MessageID); err == nil {
				m.Starred = v.Action.GetStarred()
				if e.Store.PutMessage(m) == nil {
					e.Emit("message_upsert", map[string]any{"message": m})
				}
			}
		}
	case *events.DeleteForMe:
		e.deletedForMe(v)
	case *events.DeleteChat:
		jid := e.Canonical(v.JID)
		if e.Store.Delete(jid.String()) == nil {
			e.Emit("chat_remove", map[string]any{"jid": jid.String()})
		}
	case *events.PushName:
		if name := store.PublicName(v.NewPushName); name != "" {
			e.update(v.JID, func(c *store.Chat) {
				var resolved string
				if e.Name != nil {
					resolved = e.Name(v.JID)
				}
				c.Name = store.FirstValidName(resolved, name)
			})
		}
	case *events.BusinessName:
		e.businessName(v)
	case *events.Contact:
		if v.Action != nil {
			if n := store.FirstValidName(v.Action.GetFullName(), v.Action.GetFirstName()); n != "" {
				e.update(v.JID, func(c *store.Chat) { c.Name = n })
			}
		}
	case *events.GroupInfo:
		if v.Name != nil {
			if name := store.CleanName(v.Name.Name); name != "" {
				e.update(v.JID, func(c *store.Chat) { c.Name = name })
			}
		}
		e.groupInfo(v)
	case *events.ChatPresence:
		jid := e.Canonical(v.Chat)
		if jid.Server == types.NewsletterServer || jid.Server == types.BroadcastServer {
			return
		}
		typing := v.State == types.ChatPresenceComposing
		if jid.Server == types.GroupServer && !v.Sender.IsEmpty() && v.Sender.ToNonAD() != v.Chat.ToNonAD() {
			if !v.IsFromMe {
				e.setGroupTyping(jid.String(), v.Sender, typing)
			}
			return
		}
		e.setPresence(jid.String(), &typing, nil)
	case *events.Presence:
		if v.From.Server != types.DefaultUserServer && v.From.Server != types.HiddenUserServer {
			return
		}
		online := !v.Unavailable
		e.setPresence(e.Canonical(v.From).String(), nil, &online, v.LastSeen)
	case *events.Disconnected:
		e.ClearPresence()
	}
}
func (e *Engine) message(v *events.Message) {
	v.Info.PushName = store.PublicName(v.Info.PushName)
	if v.Info.Chat == types.StatusBroadcastJID {
		e.statusMessage(v.Info, v.Message, false, v.IsViewOnce)
		if classified := classifyMessage(v.Message); classified.Kind == "text" || classified.Kind == "image" || classified.Kind == "video" {
			if !classified.Ignored {
				e.noticeStatus(v.Info)
			}
		}
		return
	}
	if v.Info.Chat.IsBroadcastList() && v.Info.IsIncomingBroadcast() && !v.Info.Sender.IsEmpty() {
		v.Info.Chat = e.Canonical(v.Info.Sender)
		v.Info.Sender = v.Info.Chat
		v.Info.IsGroup = false
	}
	rawChat := v.Info.Chat.ToNonAD().String()
	jid := e.Canonical(v.Info.Chat)
	v.Info.Chat = jid
	if jid.IsEmpty() {
		return
	}
	classified, marker := classifyIncoming(v)
	if classified.Ignored {
		if classified.Core.GetReactionMessage() != nil {
			// En vivo para que una reacción a un mensaje mío pueda avisar.
			e.persistLiveOriginal(v.Info, v.Message, rawChat, v.IsViewOnce)
			return
		}
		e.persistMessageOriginal(v.Info, v.Message, rawChat, v.IsViewOnce)
		return
	}
	if !v.Info.IsFromMe && !v.IsEdit && jid.Server == types.GroupServer {
		e.stopTypist(jid.String(), v.Info.Sender)
	}
	if !v.Info.IsFromMe && !v.IsEdit && jid.Server != types.GroupServer {
		// El aviso pudo llegar con el LID antes de conocer el número.
		e.stopTyping(jid.String())
		if rawChat != jid.String() {
			e.stopTyping(rawChat)
		}
	}
	if !marker && e.isViewOnceMarker(jid.String(), v.Info.ID) {
		e.replaceViewOnceMarker(v, rawChat)
		return
	}
	// El contador se actualiza antes de emitir el mensaje para que la UI pueda
	// pedir el recibo de leído sin una carrera con mark_read.
	senderName := e.senderName(v.Info)
	e.update(jid, func(c *store.Chat) {
		c.LocalActivity = time.Now().Unix()
		fallback := e.FallbackName(jid)
		var resolved string
		if e.Name != nil {
			resolved = e.Name(jid)
		}
		if !v.Info.IsGroup && jid.Server != types.NewsletterServer {
			resolved = store.FirstValidName(resolved, v.Info.PushName)
		}
		current := store.FirstValidName(c.Name)
		if resolved != "" && store.CleanName(resolved) != "" &&
			(current == "" || current == fallback || store.IsFallbackName(current) || c.Name == c.JID) {
			c.Name = store.CleanName(resolved)
		}
		if c.Last == nil || v.Info.Timestamp.Unix() >= c.Last.Timestamp {
			if c.Last != nil && c.Last.ID == v.Info.ID {
				return
			}
			previewText := classified.Preview
			if v.IsViewOnce {
				previewText = "Visualización única"
			}
			last := &store.Last{Preview: previewText, FromMe: v.Info.IsFromMe, Timestamp: v.Info.Timestamp.Unix(), ID: v.Info.ID}
			store.ApplyLastMetadata(last, store.Message{
				ChatJID: jid.String(), SenderJID: v.Info.Sender.ToNonAD().String(),
				SenderName: senderName, FromMe: v.Info.IsFromMe,
				Timestamp: v.Info.Timestamp.Unix(), Kind: classified.Kind, Media: classified.Media,
			}, jid.Server == types.GroupServer)
			if last.FromMe {
				last.Status = status("sent")
			} else {
				c.Unread++
			}
			c.Last = last
		}
	})
	if marker {
		e.putViewOnceMarker(v.Info, rawChat)
		return
	}
	e.persistLiveOriginal(v.Info, v.Message, rawChat, v.IsViewOnce)
}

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

// favorites aplica la lista completa publicada por app state.
func (e *Engine) favorites(v *events.AppState) {
	wanted := map[string]types.JID{}
	for _, item := range v.GetFavoritesAction().GetFavorites() {
		jid, err := types.ParseJID(item.GetID())
		if err == nil && !jid.IsEmpty() {
			jid = e.Canonical(jid)
			wanted[jid.String()] = jid
		}
	}
	for _, archived := range []bool{false, true} {
		q := store.Query{Filter: "all", Archived: archived, Limit: 200}
		for {
			p, err := e.Store.List(q)
			if err != nil {
				return
			}
			for _, c := range p.Chats {
				_, ok := wanted[c.JID]
				if c.Favorite != ok {
					jid, err := types.ParseJID(c.JID)
					if err == nil {
						e.update(jid, func(c *store.Chat) { c.Favorite = ok })
					}
				}
				delete(wanted, c.JID)
			}
			if p.NextCursor == nil {
				break
			}
			q.Cursor = p.NextCursor
		}
	}
	for _, jid := range wanted {
		e.update(jid, func(c *store.Chat) { c.Favorite = true })
	}
}

// FallbackName resuelve LID a número si existe una correspondencia local.
func (e *Engine) FallbackName(jid types.JID) string {
	if jid.Server == types.HiddenUserServer && e.ResolvePN != nil {
		if pn := e.ResolvePN(jid); !pn.IsEmpty() {
			jid = pn
		}
	}
	return store.FallbackName(jid)
}

// Canonical traslada una conversación LID a PN cuando se conoce la relación.
func (e *Engine) Canonical(jid types.JID) types.JID {
	jid = jid.ToNonAD()
	lid, pn := types.JID{}, types.JID{}
	if jid.Server == types.HiddenUserServer && e.ResolvePN != nil {
		lid = jid
		pn = e.ResolvePN(jid).ToNonAD()
	} else if jid.Server == types.DefaultUserServer && e.ResolveLID != nil {
		pn = jid
		lid = e.ResolveLID(jid).ToNonAD()
	} else {
		return jid
	}
	if lid.IsEmpty() || pn.IsEmpty() || pn.Server != types.DefaultUserServer || lid.Server != types.HiddenUserServer {
		return jid
	}
	if moved, err := e.Store.MergeF5(lid.String(), pn.String()); err == nil && moved {
		e.Emit("status_update", map[string]any{})
	}
	if moved, err := e.Store.MergeChat(lid.String(), pn.String()); err == nil && moved {
		e.Emit("chat_remove", map[string]any{"jid": lid.String(), "merged_into": pn.String()})
		if c, err := e.Store.Get(pn.String()); err == nil {
			e.Emit("chat_upsert", map[string]any{"chat": c})
		}
	}
	return pn
}
