//go:build !race

package sync

// Sin -race se exige el límite de tiempo de la carga de historial.
const enforceHistoryTimeLimit = true
