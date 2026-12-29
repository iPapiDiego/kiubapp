package sync

// ResetAccount limpia el estado de sincronización al eliminar la cuenta.
func (e *Engine) ResetAccount() {
	e.cancelVerifications()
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
