// Package backup copia y restaura chats.db antes de que cambie su formato.
//
// dir es siempre la carpeta wa: contiene chats.db, session.db (que nunca se
// toca), data-generation, cuenta-actual y copia/.
package backup

import (
	"context"
	"errors"
	"fmt"

	"whatsapp-app/sidecar/internal/securedb"
)

// Generation es la versión de datos que escribe esta aplicación.
const Generation = 2

var (
	// ErrBackup indica que la copia o la restauración no pudo completarse.
	ErrBackup = errors.New("no se pudo hacer la copia")
	// ErrOtherAccount indica que la copia pertenece a otra cuenta.
	ErrOtherAccount = errors.New("la copia es de otra cuenta")
	// errKeepPending conserva apunte, petición y temporal si no se pudo deshacer.
	errKeepPending = fmt.Errorf("%w", ErrBackup)
)

// Hooks permite interrumpir cada paso y simular el espacio libre.
type Hooks struct {
	Step      func(step string) error
	FreeBytes func(dir string) (uint64, error)
}

// Info describe la copia conservada, sin rutas ni datos personales.
type Info struct {
	CreatedAt  int64  `json:"created_at"`
	Generation int    `json:"generation"`
	Bytes      int64  `json:"bytes"`
	Account    string `json:"account"`
}

// Ensure copia chats.db cuando su generación es anterior a Generation.
func Ensure(ctx context.Context, dir string, master securedb.Key, hooks Hooks) (made bool, err error) {
	return ensure(ctx, dir, master, hooks)
}

// Restore atiende la petición pendiente de restaurar, si la hay.
func Restore(ctx context.Context, dir string, master securedb.Key, hooks Hooks) (restored bool, err error) {
	return restore(ctx, dir, master, hooks)
}

// RequestRestore deja pedida la restauración para el siguiente arranque.
func RequestRestore(dir string) error { return requestRestore(dir) }

// Status devuelve la copia conservada, o nil si no hay ninguna válida.
func Status(dir string) (*Info, error) { return status(dir) }

// MarkAccount guarda en cuenta-actual la época de la cuenta abierta, para poder
// restaurar aunque la base actual no se pueda leer.
func MarkAccount(dir, epoch string) error { return markAccount(dir, epoch) }

// FinishSkip escribe la generación y retira la marca de abrir sin copia.
func FinishSkip(dir string) error { return finishSkip(dir) }

// ClearAccount borra cuenta-actual sin tocar las copias.
func ClearAccount(dir string) error { return clearAccount(dir) }

// RemoveAll borra copia/, las bases apartadas y chats.db.restaurando.
func RemoveAll(dir string) error { return removeAll(dir) }
