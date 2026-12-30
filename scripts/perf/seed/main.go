// Genera una base cifrada sintética grande para medir el arranque del sidecar.
// Se copia al árbol temporal del sidecar (mismo módulo) y nunca toca datos reales.
package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"

	"whatsapp-app/sidecar/internal/securedb"
	"whatsapp-app/sidecar/internal/store"
)

// Misma clave sintética fija que usa la medición en TypeScript.
func syntheticMaster() (k securedb.Key) {
	for i := range k {
		k[i] = byte(0x51 + i)
	}
	return
}

// 500 MiB como startup_benchmark_test.go (125 filas de 4 MiB).
const payloadChunk = 4 * 1024 * 1024
const payloadChunks = 125

func fail(err error) {
	fmt.Fprintln(os.Stderr, err)
	os.Exit(1)
}

func main() {
	if len(os.Args) != 2 {
		fail(fmt.Errorf("uso: seed <data-dir>"))
	}
	dir := os.Args[1]
	if err := os.MkdirAll(dir, 0o700); err != nil {
		fail(err)
	}
	master := syntheticMaster()
	s, err := store.OpenWithKey(dir, master)
	if err != nil {
		fail(err)
	}
	if err := s.Close(); err != nil {
		fail(err)
	}
	key := master.Derive("chats.db")
	db, err := securedb.Open(filepath.Join(dir, "chats.db"), key, securedb.Options{WAL: true, MaxConns: 1})
	if err != nil {
		fail(err)
	}
	if _, err := db.Exec(`CREATE TABLE IF NOT EXISTS perf_payload(id INTEGER PRIMARY KEY, body BLOB)`); err != nil {
		_ = db.Close()
		fail(err)
	}
	tx, err := db.BeginTx(context.Background(), nil)
	if err != nil {
		_ = db.Close()
		fail(err)
	}
	stmt, err := tx.Prepare(`INSERT INTO perf_payload(body) VALUES (zeroblob(?))`)
	if err != nil {
		_ = tx.Rollback()
		_ = db.Close()
		fail(err)
	}
	for i := 0; i < payloadChunks; i++ {
		if _, err := stmt.Exec(payloadChunk); err != nil {
			_ = stmt.Close()
			_ = tx.Rollback()
			_ = db.Close()
			fail(err)
		}
	}
	if err := stmt.Close(); err != nil {
		_ = tx.Rollback()
		_ = db.Close()
		fail(err)
	}
	if err := tx.Commit(); err != nil {
		_ = db.Close()
		fail(err)
	}
	if _, err := db.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`); err != nil {
		_ = db.Close()
		fail(err)
	}
	if err := db.Close(); err != nil {
		fail(err)
	}
	info, err := os.Stat(filepath.Join(dir, "chats.db"))
	if err != nil {
		fail(err)
	}
	fmt.Printf("{\"bytes\":%d}\n", info.Size())
}
