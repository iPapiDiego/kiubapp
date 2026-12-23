//go:build race

package sync

// Con -race la instrumentación multiplica el tiempo varias veces y el límite de
// reloj no mide el código real; lo vigila una ejecución aparte sin -race en CI.
const enforceHistoryTimeLimit = false
