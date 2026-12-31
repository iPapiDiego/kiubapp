package sync

import (
	"math"
	"sort"
	"strconv"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

const historyBatchSize = 500

// HistoryBlock procesa un bloque de historial: guarda por lotes, actualiza chats y
// avance. Devuelve false si algo no se pudo guardar y conviene reintentar.
func (e *Engine) HistoryBlock(v *events.HistorySync) bool {
	if v.Data == nil {
		return true
	}
	e.historyMu.Lock()
	defer e.historyMu.Unlock()
	e.lockControls()
	defer e.controlMu.Unlock()
	data := v.Data
	typ := data.GetSyncType()
	if typ == waHistorySync.HistorySync_FULL && !e.historyStarted {
		e.historyStarted = true
		e.historyFailed = false
	}
	conversations := data.GetConversations()
	initial := isInitialHistory(typ)
	if initial && len(conversations) > 0 {
		_ = e.Store.SetHistoryState("partial")
	}
	for _, web := range data.GetStatusV3Messages() {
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
	successful := true
	chatIDs := make([]string, 0, len(conversations))
	for _, h := range conversations {
		rawJID, err := types.ParseJID(h.GetID())
		if err != nil || rawJID.IsEmpty() || rawJID == types.StatusBroadcastJID {
			continue
		}
		rawChat := rawJID.ToNonAD().String()
		jid := e.Canonical(rawJID)
		chatIDs = append(chatIDs, jid.String())
		updateChat := typ != waHistorySync.HistorySync_ON_DEMAND
		if !e.processHistoryConversation(h, rawChat, jid, updateChat) {
			successful = false
		}
	}
	if typ == waHistorySync.HistorySync_ON_DEMAND {
		for _, id := range chatIDs {
			e.notifyOnDemand(id)
		}
		return successful
	}
	if !initial {
		return successful
	}
	if typ == waHistorySync.HistorySync_FULL && !successful {
		e.historyFailed = true
	}
	// Solo FULL mide la carga completa: las fases previas llegan a 100 enseguida y
	// gastarían el porcentaje. 0 significa «sin avance conocido».
	p := int(data.GetProgress())
	if p < 0 || typ != waHistorySync.HistorySync_FULL {
		p = 0
	}
	if p > 100 {
		p = 100
	}
	complete := typ == waHistorySync.HistorySync_FULL && p >= 100 && !e.historyFailed
	if typ == waHistorySync.HistorySync_FULL && p >= 100 && !e.historyFailed {
		_ = e.Store.SetHistoryState("complete")
	}
	if typ == waHistorySync.HistorySync_FULL && p >= 100 {
		e.historyStarted = false
	}
	// Si algo no se guardó, el 100 % de FULL tampoco significa que haya terminado.
	if !complete && p > 99 {
		p = 99
	}
	_ = e.Store.MarkHistoryBlock(time.Now(), p)
	e.updateHistoryProgress(p, complete, chatIDs)
	return successful
}

func (e *Engine) processHistoryConversation(h *waHistorySync.Conversation, rawChat string, jid types.JID, updateChat bool) bool {
	chatStr := jid.String()
	originalChat := ""
	if rawChat != "" && rawChat != chatStr {
		originalChat = rawChat
	}
	successful := true
	var batch []store.HistoryItem
	var latest *store.Message
	var suppressed int
	removedWaiting := map[string]bool{}
	type historyVote struct {
		pollID string
		key    *waCommon.MessageKey
		hashes [][]byte
		tsMs   int64
	}
	var votes []historyVote
	flush := func() bool {
		if len(batch) == 0 {
			return true
		}
		res, err := e.Store.PutHistoryBatch(batch)
		batch = batch[:0]
		if err != nil {
			return false
		}
		suppressed += res.Suppressed
		for _, resolved := range res.Resolved {
			if resolved.Kind == "deleted" {
				removedWaiting[resolved.ID] = true
			}
			e.resolveHistoryWaiting(resolved)
		}
		if msg, ok := res.Latest[chatStr]; ok {
			if latest == nil || msg.Timestamp > latest.Timestamp ||
				(msg.Timestamp == latest.Timestamp && msg.ID > latest.ID) {
				m := msg
				latest = &m
			}
		}
		return true
	}
	for _, hm := range h.GetMessages() {
		web := hm.GetMessage()
		if web == nil {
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
		info := types.MessageInfo{
			MessageSource: types.MessageSource{Chat: jid, Sender: sender, IsFromMe: key.GetFromMe(), IsGroup: jid.Server == types.GroupServer},
			ID:            key.GetID(),
			Timestamp:     time.Unix(int64(web.GetMessageTimestamp()), 0),
			ServerID:      int(web.GetNewsletterServerID()),
		}
		for _, update := range web.GetPollUpdates() {
			if key.GetID() == "" || update.GetPollUpdateMessageKey() == nil || update.GetVote() == nil {
				continue
			}
			tsMs := update.GetSenderTimestampMS()
			if tsMs <= 0 {
				tsMs = int64(web.GetMessageTimestamp()) * 1000
			}
			votes = append(votes, historyVote{pollID: key.GetID(), key: update.GetPollUpdateMessageKey(), hashes: update.GetVote().GetSelectedOptions(), tsMs: tsMs})
		}
		if web.GetMessage() == nil {
			continue
		}
		if web.GetMessage().GetSecretEncryptedMessage() != nil {
			if !flush() {
				successful = false
			}
			e.handleSecretEdit(&events.Message{Info: info, Message: web.GetMessage()})
			continue
		}
		if web.GetMessage().GetEditedMessage() != nil && !flush() {
			successful = false
		}
		if edited, ok := e.historyEdited(info, web.GetMessage(), originalChat); ok {
			if len(batch) >= historyBatchSize && !flush() {
				successful = false
			}
			core := historyEditedCore(web.GetMessage())
			var source []byte
			if edited.Media != nil && core != nil {
				source, _ = proto.Marshal(mediaSourceDescriptor(core))
			} else if hasLinkThumb(edited) && core != nil {
				source = linkThumbBytes(core)
			}
			batch = append(batch, store.HistoryItem{Message: edited, Source: source, Control: e.incomingOptions(), EditTime: historyEditTime(web.GetMessage(), info.Timestamp.UnixMilli())})
			continue
		}
		classified := classifyMessage(web.GetMessage())
		if historyRegular(web.GetMessage(), classified) {
			out := e.mapMessageClassified(info, web.GetMessage(), classified, originalChat)
			if web.Starred != nil {
				out.Starred = web.GetStarred()
			}
			if out.ID != "" {
				var source []byte
				if out.Media != nil && !classified.ViewOnce {
					source, _ = proto.Marshal(mediaSourceDescriptor(classified.Core))
				} else if hasLinkThumb(out) {
					source = linkThumbBytes(classified.Core)
				}
				if len(batch) >= historyBatchSize && !flush() {
					successful = false
				}
				batch = append(batch, store.HistoryItem{Message: out, Source: source, Control: e.incomingOptions()})
			}
			continue
		}
		if !flush() {
			successful = false
		}
		if !e.persistWithOriginal(info, web.GetMessage(), false, originalChat) {
			successful = false
		}
		if protocol := classified.Core.GetProtocolMessage(); protocol != nil && protocol.GetType() == waE2E.ProtocolMessage_REVOKE {
			e.waitHistoryControl(chatStr, protocol.GetKey().GetID())
		}
		if web.Starred != nil && key.GetID() != "" {
			if stored, err := e.Store.GetMessage(chatStr, key.GetID()); err == nil && !stored.Starred && web.GetStarred() {
				stored.Starred = true
				_ = e.Store.PutMessage(stored)
			}
		}
	}
	if !flush() {
		successful = false
	}
	for _, vote := range votes {
		if updated, ok := e.applyHistoryPollVote(chatStr, vote.pollID, vote.key, vote.hashes, vote.tsMs); ok {
			e.emitMessage(updated, false)
		}
	}
	if err := e.Store.ResolveEarlyReads(chatStr); err != nil {
		return false
	}
	if updateChat {
		cleared, clearErr := e.Store.ClearedBefore(chatStr)
		if clearErr != nil {
			return false
		}
		available := 0
		if cleared != 0 {
			available, clearErr = e.Store.IncomingAfterClear(chatStr, cleared)
			if clearErr != nil {
				return false
			}
		}
		readCount, hasRead, readErr := e.Store.UnreadAfterCursor(chatStr)
		if readErr != nil {
			return false
		}
		current, _ := e.Store.Get(chatStr)
		var ownCount int
		var hasOwn bool
		if h.GetUnreadCount() > 0 {
			var ownErr error
			ownCount, hasOwn, ownErr = e.Store.UnreadAfterOwnMessage(chatStr)
			if ownErr != nil {
				return false
			}
		}
		candidate := historyLast(h, current.Last, func(id string) bool {
			m, err := e.Store.GetMessage(chatStr, id)
			return err != nil || removedWaiting[id] || m.Kind == "system" || m.Kind == "waiting" || (cleared != 0 && m.Timestamp <= cleared) || e.Store.DeletedForMe(chatStr, id)
		})
		if candidate != nil {
			if stored, err := e.Store.GetMessage(chatStr, candidate.ID); err == nil {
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
			localNewer := c.LocalActivity > 0 && c.LocalActivity >= newest
			if !localNewer {
				if h.UnreadCount != nil {
					c.Unread = max(0, int(h.GetUnreadCount())-suppressed)
					if cleared != 0 {
						c.Unread = min(c.Unread, available)
					}
					if hasRead {
						c.Unread = min(c.Unread, readCount)
					}
					if hasOwn {
						c.Unread = min(c.Unread, ownCount)
					}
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
	if latest != nil && updateChat {
		if final, err := e.Store.GetMessage(chatStr, latest.ID); err == nil && final.Kind != "deleted" {
			e.emitMessage(final, false)
		}
	}
	return successful
}

func historyRegular(m *waE2E.Message, classified classifiedMessage) bool {
	if m == nil || m.GetEditedMessage() != nil || classified.Core == nil {
		return false
	}
	if classified.Ignored || classified.Core.GetProtocolMessage() != nil || classified.Core.GetReactionMessage() != nil {
		return false
	}
	if pin, _ := extractPin(m, classified.Core); pin != nil {
		return false
	}
	return true
}

// ImportNewsletterMessages guarda mensajes antiguos traídos de un canal.
func (e *Engine) ImportNewsletterMessages(chat types.JID, msgs []*types.NewsletterMessage) (int, error) {
	chat = chat.ToNonAD()
	chatStr := chat.String()
	batch := make([]store.HistoryItem, 0, len(msgs))
	anchorTime := int64(0)
	if anchor, err := e.Store.HistoryAnchor(chatStr); err == nil {
		anchorTime = anchor.Timestamp
	}
	for _, item := range msgs {
		if item == nil || item.Message == nil {
			continue
		}
		id := item.MessageID
		if id == "" {
			id = strconv.Itoa(item.MessageServerID)
		}
		timestamp := item.Timestamp
		if timestamp.IsZero() {
			timestamp = time.Now()
		}
		if anchorTime > 0 && timestamp.Unix() >= anchorTime {
			continue
		}
		classified := classifyMessage(item.Message)
		if !historyRegular(item.Message, classified) {
			continue
		}
		info := types.MessageInfo{
			MessageSource: types.MessageSource{Chat: chat, Sender: chat},
			ID:            id,
			Timestamp:     timestamp,
			ServerID:      item.MessageServerID,
		}
		out := e.mapMessageClassified(info, item.Message, classified, "")
		out.ServerID = item.MessageServerID
		var source []byte
		if out.Media != nil && !classified.ViewOnce {
			source, _ = proto.Marshal(mediaSourceDescriptor(classified.Core))
		} else if hasLinkThumb(out) {
			source = linkThumbBytes(classified.Core)
		}
		batch = append(batch, store.HistoryItem{Message: out, Source: source, Control: e.incomingOptions()})
	}
	if len(batch) == 0 {
		return 0, nil
	}
	sort.Slice(batch, func(i, j int) bool {
		if batch[i].Message.Timestamp == batch[j].Message.Timestamp {
			return batch[i].Message.ID < batch[j].Message.ID
		}
		return batch[i].Message.Timestamp < batch[j].Message.Timestamp
	})
	if _, err := e.Store.PutHistoryBatch(batch); err != nil {
		return 0, err
	}
	return len(batch), nil
}

// historyNewest devuelve la marca de tiempo más reciente del bloque de historial.
func historyNewest(h *waHistorySync.Conversation) int64 {
	var newest int64
	for _, hm := range h.GetMessages() {
		if web := hm.GetMessage(); web != nil {
			if ts := int64(web.GetMessageTimestamp()); ts > newest {
				newest = ts
			}
		}
	}
	return newest
}

// historyLast elige el último mensaje real del historial más reciente que el actual.
// deleted descarta lo borrado «para mí», que no debe volver ni como vista previa.
func historyLast(h *waHistorySync.Conversation, current *store.Last, deleted func(string) bool) *store.Last {
	var candidate *store.Last
	latest := current
	for _, hm := range h.GetMessages() {
		m := hm.GetMessage()
		if m == nil || m.GetMessage() == nil || isControlMessage(m.GetMessage()) {
			continue
		}
		key := m.GetKey()
		if key.GetID() == "" || deleted(key.GetID()) {
			continue
		}
		t := int64(m.GetMessageTimestamp())
		if latest != nil && latest.Timestamp >= t {
			continue
		}
		last := &store.Last{Preview: preview(m.GetMessage()), Timestamp: t, FromMe: key.GetFromMe(), ID: key.GetID()}
		if last.FromMe {
			last.Status = status("sent")
		}
		candidate = last
		latest = last
	}
	return candidate
}
