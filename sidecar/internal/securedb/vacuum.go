package securedb

import (
	"context"
	"database/sql"
	"time"
)

// VacuumLimit es el plazo máximo que el cierre de sesión dedica a compactar
// cada base. secure_delete ya borra las páginas; el VACUUM es limpieza extra.
const VacuumLimit = 3 * time.Second

// Vacuum ejecuta el VACUUM respetando la cancelación del contexto. Las pruebas
// pueden sustituirlo para simular un disco lleno o una base atascada.
var Vacuum = func(ctx context.Context, db *sql.DB) error {
	_, err := db.ExecContext(ctx, "VACUUM")
	return err
}
