package backup

import (
	"fmt"
	"os"
)

// warnTechnical escribe un aviso técnico genérico, sin rutas ni datos.
func warnTechnical(message string) {
	_, _ = fmt.Fprintln(os.Stderr, "warn: "+message)
}
