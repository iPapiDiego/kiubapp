package backup

import (
	"context"
	"database/sql"
	"strings"

	"whatsapp-app/sidecar/internal/securedb"
)

func integrityCheck(ctx context.Context, db *sql.DB) error {
	var result string
	if err := db.QueryRowContext(ctx, "PRAGMA integrity_check").Scan(&result); err != nil {
		return mapCopyError(ctx, err)
	}
	if result != "ok" {
		return safeErr("la copia está dañada")
	}
	return nil
}

func measureDB(ctx context.Context, db *sql.DB) (map[string]int64, int64, error) {
	rows, err := db.QueryContext(ctx, "SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")
	if err != nil {
		return nil, 0, err
	}
	var names []string
	for rows.Next() {
		var name string
		if err = rows.Scan(&name); err != nil {
			_ = rows.Close()
			return nil, 0, err
		}
		names = append(names, name)
	}
	if err = rows.Err(); err != nil {
		_ = rows.Close()
		return nil, 0, err
	}
	_ = rows.Close()
	counts := map[string]int64{}
	for _, name := range names {
		var count int64
		query := `SELECT count(*) FROM "` + strings.ReplaceAll(name, `"`, `""`) + `"`
		if err = db.QueryRowContext(ctx, query).Scan(&count); err != nil {
			return nil, 0, err
		}
		counts[name] = count
	}
	schema, err := db.QueryContext(ctx, "SELECT type,name,tbl_name,coalesce(sql,'') FROM sqlite_schema ORDER BY type,name")
	if err != nil {
		return nil, 0, err
	}
	for schema.Next() {
		var typ, name, table, ddl string
		if err = schema.Scan(&typ, &name, &table, &ddl); err != nil {
			_ = schema.Close()
			return nil, 0, err
		}
		counts["\x00schema:"+typ+"\x00"+name+"\x00"+table+"\x00"+ddl] = 0
	}
	if err = schema.Err(); err != nil {
		_ = schema.Close()
		return nil, 0, err
	}
	_ = schema.Close()
	for _, pragma := range []string{"user_version", "application_id"} {
		var value int64
		if err = db.QueryRowContext(ctx, "PRAGMA "+pragma).Scan(&value); err != nil {
			return nil, 0, err
		}
		counts["\x00pragma:"+pragma] = value
	}
	var fk int64
	if err = db.QueryRowContext(ctx, "SELECT count(*) FROM pragma_foreign_key_check").Scan(&fk); err != nil {
		return nil, 0, err
	}
	return counts, fk, nil
}

// inspectDB valida integridad, esquema y conteos, y lee la época si existe.
func inspectDB(ctx context.Context, db *sql.DB) (map[string]int64, int64, string, error) {
	if err := integrityCheck(ctx, db); err != nil {
		return nil, 0, "", err
	}
	counts, fk, err := measureDB(ctx, db)
	if err != nil {
		return nil, 0, "", mapCopyError(ctx, err)
	}
	var epoch string
	if err := db.QueryRowContext(ctx, "SELECT value FROM app_metadata WHERE key='account_epoch'").Scan(&epoch); err != nil {
		epoch = ""
	}
	return counts, fk, strings.TrimSpace(epoch), nil
}

func verifyEncrypted(ctx context.Context, path string, key securedb.Key, want map[string]int64, wantFK int64) error {
	info, exists, err := lstatRegular(path)
	if err != nil {
		return err
	}
	if !exists || info.Size() == 0 {
		return safeErr("la copia no existe")
	}
	db, err := securedb.Open(path, key, securedb.Options{ReadOnly: true, MaxConns: 1})
	if err != nil {
		return mapCopyError(ctx, err)
	}
	defer db.Close()
	if err := integrityCheck(ctx, db); err != nil {
		return err
	}
	got, fk, err := measureDB(ctx, db)
	if err != nil {
		return mapCopyError(ctx, err)
	}
	if fk != wantFK || !sameCounts(got, want) {
		return safeErr("la copia no coincide")
	}
	return nil
}
