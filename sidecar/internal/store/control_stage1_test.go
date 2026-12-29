package store

import (
	"database/sql"
	"testing"
)

func TestStage1MigracionDeControlesEsAtomica(t *testing.T) {
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	// La segunda creación de índice fallará por faltar received_at.
	if _, err = db.Exec(`CREATE TABLE pending_controls(chat_jid TEXT,message_id TEXT)`); err != nil {
		t.Fatal(err)
	}
	s := &Store{db: db}
	if err = s.migrateControls(); err == nil {
		t.Fatal("la migración incompleta debía fallar")
	}
	var count int
	if err = db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='pending_controls_target'`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatal("la migración dejó un índice parcial")
	}
	if err = db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='pending_controls'`).Scan(&count); err != nil || count != 1 {
		t.Fatal("se alteró la tabla previa")
	}
}
