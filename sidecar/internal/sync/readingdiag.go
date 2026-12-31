package sync

import (
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/readingdiag"
	"whatsapp-app/sidecar/internal/store"
)

func diagClass(j types.JID) string {
	switch {
	case j == types.StatusBroadcastJID:
		return "estado"
	case j.Server == types.GroupServer:
		return "grupo"
	case j.Server == types.HiddenUserServer:
		return "lid"
	default:
		return "persona"
	}
}
func (e *Engine) diagUnread(j types.JID) int {
	c, err := e.Store.Get(j.String())
	if err != nil {
		return 0
	}
	return c.Unread
}
func (e *Engine) diagnosticReceipt(v *events.Receipt) func() {
	j := v.Chat
	isStatus := j == types.StatusBroadcastJID
	if !isStatus {
		j = e.Canonical(j)
	}
	entry := readingdiag.Event{Source: "receipt", Kind: string(v.Type), Class: diagClass(v.Chat), FromMe: v.IsFromMe, Read: v.Type == types.ReceiptTypeRead || v.Type == types.ReceiptTypeReadSelf, IDs: len(v.MessageIDs)}
	if v.Type == types.ReceiptTypeDelivered {
		entry.Kind = "delivered"
	}
	eligible := 0
	unseen := 0
	var newest int64
	if !isStatus {
		entry.Before = e.diagUnread(j)
		for _, id := range v.MessageIDs {
			if m, err := e.Store.GetMessage(j.String(), id); err == nil {
				entry.Known++
				if store.CountsUnread(m) {
					eligible++
					if m.Timestamp > newest {
						newest = m.Timestamp
					}
				}
			}
		}
	} else {
		author := v.Sender
		if v.IsFromMe && !v.MessageSender.IsEmpty() {
			author = v.MessageSender
		}
		for _, id := range v.MessageIDs {
			item, _, err := e.Store.Status(author.ToNonAD().String(), id)
			if err != nil && e.Person(author) != author.ToNonAD() {
				item, _, err = e.Store.Status(e.Person(author).String(), id)
			}
			if err == nil {
				entry.Known++
				if !item.Viewed {
					unseen++
				}
			}
		}
	}
	cursorTime, cursorValid := int64(0), false
	if !isStatus {
		cursorTime, cursorValid = e.Store.DiagnosticReadCursor(j.String())
	}
	ownRead := v.Type == types.ReceiptTypeReadSelf || (v.Type == types.ReceiptTypeRead && v.IsFromMe)
	return func() {
		if !isStatus {
			entry.After = e.diagUnread(j)
		}
		switch {
		case !ownRead:
			entry.Reason = "tipo_excluido"
		case len(v.MessageIDs) == 0:
			entry.Reason = "sin_ids"
		case entry.Known == 0:
			entry.Reason = "ids_desconocidos"
		case !isStatus && eligible == 0:
			entry.Reason = "tipo_excluido"
		case !isStatus && cursorValid && newest < cursorTime:
			entry.Reason = "anterior_cursor"
		case (isStatus && unseen > 0) || entry.After < entry.Before:
			entry.Reason = "aplicado"
		default:
			entry.Reason = "sin_cambio"
		}
		e.Diagnostic(entry)
	}
}
func (e *Engine) diagnosticAppState(v *events.MarkChatAsRead) func() {
	j := e.Canonical(v.JID)
	entry := readingdiag.Event{Source: "appstate", Kind: "sin_accion", Class: diagClass(v.JID), FromMe: true, FullSync: v.FromFullSync, Before: e.diagUnread(j)}
	if v.Action != nil {
		entry.Read = v.Action.GetRead()
		entry.Range = v.Action.GetMessageRange() != nil
		if entry.Range {
			items := v.Action.GetMessageRange().GetMessages()
			entry.IDs = len(items)
			for _, item := range items {
				if id := item.GetKey().GetID(); id != "" {
					if _, err := e.Store.GetMessage(j.String(), id); err == nil {
						entry.Known++
					}
				}
			}
		}
		if entry.Read {
			entry.Kind = "read"
		} else {
			entry.Kind = "unread"
		}
	}
	return func() {
		entry.After = e.diagUnread(j)
		switch {
		case v.Action == nil:
			entry.Reason = "sin_accion"
		case entry.After != entry.Before:
			entry.Reason = "aplicado"
		default:
			entry.Reason = "sin_cambio"
		}
		e.Diagnostic(entry)
	}
}
