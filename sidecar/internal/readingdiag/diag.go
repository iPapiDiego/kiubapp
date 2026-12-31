// Package readingdiag registra únicamente contadores técnicos, si se activa explícitamente.
package readingdiag

import (
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"syscall"
	"time"
)

const maxBytes = 256 * 1024

type Event struct {
	Source, Kind, Class, Reason   string
	FromMe, FullSync, Read, Range bool
	IDs, Known, Before, After     int
}

type Logger struct {
	mu   sync.Mutex
	file *os.File
}

func allowed(value string, choices ...string) string {
	for _, v := range choices {
		if value == v {
			return v
		}
	}
	return "otro"
}

// Open solo crea el registro al activar KIUB_DIAG_LECTURAS=1.
func Open(dir string) *Logger {
	if os.Getenv("KIUB_DIAG_LECTURAS") != "1" {
		return nil
	}
	l := &Logger{}
	fd, err := syscall.Open(filepath.Join(dir, "diag-lecturas.log"), syscall.O_WRONLY|syscall.O_CREAT|syscall.O_APPEND|syscall.O_NOFOLLOW|syscall.O_CLOEXEC, 0600)
	if err == nil {
		f := os.NewFile(uintptr(fd), "diag-lecturas")
		info, e := f.Stat()
		if e != nil || !info.Mode().IsRegular() || f.Chmod(0600) != nil {
			_ = f.Close()
		} else {
			l.file = f
		}
	}
	l.Log(Event{Source: "inicio", Kind: "v1"})
	return l
}

// Log acepta solo valores de listas cerradas; nunca recibe identificadores o contenido.
func (l *Logger) Log(e Event) {
	if l == nil {
		return
	}
	source := allowed(e.Source, "inicio", "conexion", "receipt", "appstate")
	kind := allowed(e.Kind, "v1", "read", "read-self", "delivered", "played", "sender", "retry", "inactive", "played-self", "server-error", "peer_msg", "hist_sync", "unread", "sin_accion")
	class := allowed(e.Class, "persona", "grupo", "lid", "estado")
	reason := allowed(e.Reason, "aplicado", "sin_cambio", "ids_desconocidos", "tipo_excluido", "sin_ids", "sin_accion", "error", "pendiente", "anterior_cursor")
	line := fmt.Sprintf("%s origen=%s tipo=%s clase=%s is_from_me=%t from_full_sync=%t read=%t message_range=%t ids=%d conocidos=%d antes=%d despues=%d motivo=%s\n", time.Now().UTC().Format(time.RFC3339), source, kind, class, e.FromMe, e.FullSync, e.Read, e.Range, e.IDs, e.Known, e.Before, e.After, reason)
	l.mu.Lock()
	defer l.mu.Unlock()
	_, _ = fmt.Fprint(os.Stderr, line)
	if l.file == nil {
		return
	}
	st, err := l.file.Stat()
	if err != nil {
		return
	}
	if st.Size()+int64(len(line)) > maxBytes {
		if l.file.Truncate(0) != nil {
			return
		}
	}
	_, _ = l.file.WriteString(line)
}
func (l *Logger) Close() {
	if l == nil {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.file != nil {
		_ = l.file.Close()
		l.file = nil
	}
}
