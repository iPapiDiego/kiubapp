package store

import (
	"database/sql"
	"slices"

	"github.com/ncruces/go-sqlite3/driver"
)

// pinned_store_test.go abre su base antigua con el nombre "sqlite", que antes
// registraba modernc. Se apunta a ncruces; el condicional evita registrarlo dos
// veces mientras modernc siga presente.
func init() {
	if !slices.Contains(sql.Drivers(), "sqlite") {
		sql.Register("sqlite", &driver.SQLite{})
	}
}
