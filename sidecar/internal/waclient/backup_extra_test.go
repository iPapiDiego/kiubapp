package waclient

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"whatsapp-app/sidecar/internal/securedb"
)

func TestD9SinCopiaSeQuedaSiAbrirFalla(t *testing.T) {
	dir := t.TempDir()
	base := filepath.Join(dir, "chats.db")
	db, err := securedb.Open(base, masterKey().Derive("chats.db"), securedb.Options{WAL: true, MaxConns: 1})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("CREATE TABLE messages(x INTEGER)"); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	skip := filepath.Join(dir, "copia", "sin-copia")
	if err := os.MkdirAll(filepath.Dir(skip), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(skip, nil, 0600); err != nil {
		t.Fatal(err)
	}
	c, err := fixOpen(dir)
	if err == nil {
		c.Close()
		t.Fatal("la base incompatible abrió")
	}
	if _, lerr := os.Lstat(skip); lerr != nil {
		t.Errorf("sin-copia desapareció tras fallar la apertura: %v", lerr)
	}
	if _, lerr := os.Lstat(filepath.Join(dir, "data-generation")); !errors.Is(lerr, os.ErrNotExist) {
		t.Errorf("se escribió la generación aunque falló la apertura: %v", lerr)
	}
}
