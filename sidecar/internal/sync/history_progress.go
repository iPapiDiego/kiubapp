package sync

import (
	"time"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
)

// HistoryIdleLimit es el tiempo sin bloques tras el cual la carga se da por detenida.
const HistoryIdleLimit = 30 * time.Minute

type historyProgress struct {
	active  bool
	phase   string
	percent int
	chats   map[string]struct{}
}

func (e *Engine) emitHistoryProgress(phase string, percent, chats int) {
	if e.Emit == nil {
		return
	}
	e.Emit("sync_progress", map[string]any{"phase": phase, "percent": percent, "chats": chats})
}

func (e *Engine) stopHistoryProgress() {
	e.progressMu.Lock()
	e.stallGen++
	if e.stallTimer != nil {
		e.stallTimer.Stop()
		e.stallTimer = nil
	}
	e.progress = historyProgress{}
	e.progressMu.Unlock()
}

func (e *Engine) updateHistoryProgress(p int, complete bool, chatIDs []string) {
	if complete {
		e.progressMu.Lock()
		e.stallGen++
		if e.stallTimer != nil {
			e.stallTimer.Stop()
			e.stallTimer = nil
		}
		if e.progress.chats == nil {
			e.progress.chats = map[string]struct{}{}
		}
		for _, id := range chatIDs {
			if id != "" {
				e.progress.chats[id] = struct{}{}
			}
		}
		e.progress.active = false
		e.progress.phase = "complete"
		e.progress.percent = 100
		chats := len(e.progress.chats)
		e.progressMu.Unlock()
		e.emitHistoryProgress("complete", 100, chats)
		return
	}
	e.progressMu.Lock()
	if !e.progress.active {
		e.progress = historyProgress{active: true, chats: map[string]struct{}{}}
	}
	e.progress.active = true
	e.progress.phase = "syncing"
	if p > e.progress.percent {
		e.progress.percent = p
	}
	for _, id := range chatIDs {
		if id != "" {
			e.progress.chats[id] = struct{}{}
		}
	}
	percent := e.progress.percent
	chats := len(e.progress.chats)
	e.stallGen++
	gen := e.stallGen
	if e.stallTimer != nil {
		e.stallTimer.Stop()
	}
	delay := e.historyStall
	if delay <= 0 {
		delay = HistoryIdleLimit
	}
	e.stallTimer = time.AfterFunc(delay, func() {
		e.progressMu.Lock()
		if gen != e.stallGen || !e.progress.active || e.progress.phase == "complete" {
			e.progressMu.Unlock()
			return
		}
		e.progress.phase = "stalled"
		e.stallTimer = nil
		percent := e.progress.percent
		chats := len(e.progress.chats)
		e.progressMu.Unlock()
		e.emitHistoryProgress("stalled", percent, chats)
	})
	e.progressMu.Unlock()
	e.emitHistoryProgress("syncing", percent, chats)
}

// ExpectOnDemand registra la espera de la respuesta ON_DEMAND de un chat concreto.
func (e *Engine) ExpectOnDemand(chat string) (<-chan struct{}, func()) {
	e.onDemandMu.Lock()
	if e.onDemand == nil {
		e.onDemand = map[string]chan struct{}{}
	}
	ch := e.onDemand[chat]
	if ch == nil {
		ch = make(chan struct{})
		e.onDemand[chat] = ch
	}
	e.onDemandMu.Unlock()
	cancel := func() {
		e.onDemandMu.Lock()
		if e.onDemand[chat] == ch {
			delete(e.onDemand, chat)
		}
		e.onDemandMu.Unlock()
	}
	return ch, cancel
}

func (e *Engine) notifyOnDemand(chat string) {
	e.onDemandMu.Lock()
	if ch, ok := e.onDemand[chat]; ok {
		delete(e.onDemand, chat)
		close(ch)
	}
	e.onDemandMu.Unlock()
}

func isInitialHistory(typ waHistorySync.HistorySync_HistorySyncType) bool {
	return typ == waHistorySync.HistorySync_INITIAL_BOOTSTRAP ||
		typ == waHistorySync.HistorySync_RECENT ||
		typ == waHistorySync.HistorySync_FULL
}

// HistoryInProgress indica que el historial inicial aún está recibiendo bloques.
func (e *Engine) HistoryInProgress() bool {
	e.progressMu.Lock()
	defer e.progressMu.Unlock()
	return e.progress.active && e.progress.phase != "complete"
}
