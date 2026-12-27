package securedb

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestCheckPendingWALLeavesAllFilesUnchanged(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "synthetic.db")
	key := Key{1, 2, 3}
	db, err := Open(path, key, Options{WAL: true, MaxConns: 1})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec("CREATE TABLE synthetic (v INTEGER); INSERT INTO synthetic VALUES (42)"); err != nil {
		t.Fatal(err)
	}
	snapshot := func() map[string][]byte {
		out := map[string][]byte{}
		entries, e := os.ReadDir(dir)
		if e != nil {
			t.Fatal(e)
		}
		for _, entry := range entries {
			b, e := os.ReadFile(filepath.Join(dir, entry.Name()))
			if e != nil {
				t.Fatal(e)
			}
			out[entry.Name()] = b
		}
		return out
	}
	before := snapshot()
	if err := Check(context.Background(), path, key); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(before, snapshot()) {
		t.Fatal("correct-key check changed files")
	}
	wrong := key
	wrong[0]++
	if err := Check(context.Background(), path, wrong); !errors.Is(err, ErrKey) {
		t.Fatalf("expected ErrKey, got %v", err)
	}
	if !reflect.DeepEqual(before, snapshot()) {
		t.Fatal("wrong-key check changed files")
	}
	var got int
	if err := db.QueryRow("SELECT v FROM synthetic").Scan(&got); err != nil || got != 42 {
		t.Fatalf("WAL data lost: %d %v", got, err)
	}
}
