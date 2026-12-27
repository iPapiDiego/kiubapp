package waclient

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"whatsapp-app/sidecar/internal/securedb"
)

func preflightSnapshot(t *testing.T, dir string) map[string][]byte {
	t.Helper()
	out := make(map[string][]byte)
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, entry.Name()))
		if err != nil {
			t.Fatal(err)
		}
		out[entry.Name()] = b
	}
	return out
}

func TestPreflightChecksBothKeysBeforeModifyingEitherDatabase(t *testing.T) {
	for _, wrong := range []string{"session.db", "chats.db"} {
		t.Run(wrong, func(t *testing.T) {
			dir := t.TempDir()
			master := masterKey()
			other := master
			other[0] ^= 0xff
			for _, name := range []string{"session.db", "chats.db"} {
				key := master
				if name == wrong {
					key = other
				}
				db, err := securedb.Open(filepath.Join(dir, name), key.Derive(name), securedb.Options{WAL: true, MaxConns: 1})
				if err != nil {
					t.Fatal(err)
				}
				if _, err := db.Exec("CREATE TABLE synthetic (id INTEGER); INSERT INTO synthetic VALUES (1)"); err != nil {
					t.Fatal(err)
				}
				if err := db.Close(); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(filepath.Join(dir, name+"-shm"), bytes.Repeat([]byte{42}, 32), 0600); err != nil {
					t.Fatal(err)
				}
			}
			before := preflightSnapshot(t, dir)
			_, err := OpenWithKey(dir, filepath.Join(t.TempDir(), "cache"), master, nil)
			if !errors.Is(err, securedb.ErrKey) {
				t.Fatalf("expected ErrKey, got %v", err)
			}
			if after := preflightSnapshot(t, dir); !reflect.DeepEqual(before, after) {
				t.Fatal("preflight changed database files")
			}
		})
	}
}

func TestPreflightConflictDoesNotMigrateSession(t *testing.T) {
	dir := t.TempDir()
	legacySession(t, dir)
	legacyHistory(t, dir)
	if err := os.WriteFile(filepath.Join(dir, "chats.db.plain"), []byte("synthetic"), 0600); err != nil {
		t.Fatal(err)
	}
	before := preflightSnapshot(t, dir)
	_, err := OpenWithKey(dir, filepath.Join(t.TempDir(), "cache"), masterKey(), nil)
	if !errors.Is(err, securedb.ErrConflict) {
		t.Fatalf("expected conflict, got %v", err)
	}
	if after := preflightSnapshot(t, dir); !reflect.DeepEqual(before, after) {
		t.Fatal("preflight changed original files")
	}
}
