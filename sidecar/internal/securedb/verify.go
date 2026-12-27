package securedb

import (
	"context"
	"database/sql"
	"strings"
)

func integrity(ctx context.Context, db *sql.DB) error {
	var s string
	if e := db.QueryRowContext(ctx, "PRAGMA integrity_check").Scan(&s); e != nil {
		return classifyError(ctx, e, false)
	}
	if s != "ok" {
		return ErrCorrupt
	}
	return nil
}
func measure(ctx context.Context, db *sql.DB) (map[string]int64, int64, error) {
	rows, e := db.QueryContext(ctx, "SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")
	if e != nil {
		return nil, 0, e
	}
	var names []string
	for rows.Next() {
		var n string
		if e = rows.Scan(&n); e != nil {
			_ = rows.Close()
			return nil, 0, e
		}
		names = append(names, n)
	}
	e = rows.Err()
	_ = rows.Close()
	if e != nil {
		return nil, 0, e
	}
	counts := map[string]int64{}
	for _, name := range names {
		var n int64
		q := `SELECT count(*) FROM "` + strings.ReplaceAll(name, `"`, `""`) + `"`
		if e = db.QueryRowContext(ctx, q).Scan(&n); e != nil {
			return nil, 0, e
		}
		counts[name] = n
	}
	schema, e := db.QueryContext(ctx, "SELECT type,name,tbl_name,coalesce(sql,'') FROM sqlite_schema ORDER BY type,name")
	if e != nil {
		return nil, 0, e
	}
	for schema.Next() {
		var typ, name, table, ddl string
		if e = schema.Scan(&typ, &name, &table, &ddl); e != nil {
			_ = schema.Close()
			return nil, 0, e
		}
		counts["\x00schema:"+typ+"\x00"+name+"\x00"+table+"\x00"+ddl] = 0
	}
	e = schema.Err()
	_ = schema.Close()
	if e != nil {
		return nil, 0, e
	}
	for _, p := range []string{"user_version", "application_id"} {
		var v int64
		if e = db.QueryRowContext(ctx, "PRAGMA "+p).Scan(&v); e != nil {
			return nil, 0, e
		}
		counts["\x00pragma:"+p] = v
	}
	var fk int64
	e = db.QueryRowContext(ctx, "SELECT count(*) FROM pragma_foreign_key_check").Scan(&fk)
	return counts, fk, e
}
func verify(ctx context.Context, path string, key Key, want map[string]int64, fk int64) error {
	db, e := openContext(ctx, path, key, Options{ReadOnly: true, MaxConns: 1})
	if e != nil {
		return e
	}
	defer db.Close()
	if e = integrity(ctx, db); e != nil {
		return e
	}
	got, n, e := measure(ctx, db)
	if e != nil {
		return classifyError(ctx, e, false)
	}
	if n != fk || len(got) != len(want) {
		return ErrCorrupt
	}
	for k, v := range want {
		n, ok := got[k]
		if !ok || n != v {
			return ErrCorrupt
		}
	}
	return nil
}
