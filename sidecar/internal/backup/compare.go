package backup

import (
	"context"
	"database/sql"
	"reflect"
	"strings"
)

// sameDBContents solo confirma «done» si puede comparar todas las filas.
func sameDBContents(ctx context.Context, left, right *sql.DB) bool {
	rows, err := left.QueryContext(ctx, "SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")
	if err != nil {
		return false
	}
	var tables []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			_ = rows.Close()
			return false
		}
		tables = append(tables, name)
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return false
	}
	if err := rows.Close(); err != nil {
		return false
	}
	for _, table := range tables {
		if !sameTable(ctx, left, right, table) {
			return false
		}
	}
	return true
}

func sameTable(ctx context.Context, left, right *sql.DB, table string) bool {
	name := `"` + strings.ReplaceAll(table, `"`, `""`) + `"`
	// La restauración copia páginas SQLite: si el orden de lectura no permite
	// demostrar igualdad, se comunica failed. Evitamos ordenar todo en memoria.
	query := "SELECT * FROM " + name
	a, err := left.QueryContext(ctx, query)
	if err != nil {
		return false
	}
	defer a.Close()
	b, err := right.QueryContext(ctx, query)
	if err != nil {
		return false
	}
	defer b.Close()
	names, err := a.Columns()
	if err != nil || len(names) == 0 {
		return false
	}
	otherNames, err := b.Columns()
	if err != nil || !reflect.DeepEqual(names, otherNames) {
		return false
	}
	for a.Next() {
		if !b.Next() {
			return false
		}
		av, bv := make([]any, len(names)), make([]any, len(names))
		ap, bp := make([]any, len(names)), make([]any, len(names))
		for i := range av {
			ap[i], bp[i] = &av[i], &bv[i]
		}
		if a.Scan(ap...) != nil || b.Scan(bp...) != nil || !reflect.DeepEqual(av, bv) {
			return false
		}
	}
	return a.Err() == nil && !b.Next() && b.Err() == nil
}
