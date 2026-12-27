package securedb

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/ncruces/go-sqlite3"
)

// plainProbe anota los PRAGMA vigentes cuando una conexión ejecuta algo sobre
// una base sin cifrar. Solo actúa mientras on es true.
var plainProbe struct {
	sync.Mutex
	on, registered bool
	seen           int
	bad            map[string]bool
}

func pragmaInt(c *sqlite3.Conn, name string) int {
	s, _, err := c.Prepare("PRAGMA " + name)
	if err != nil {
		return -1
	}
	defer s.Close()
	if !s.Step() {
		return -1
	}
	return s.ColumnInt(0)
}

func probeConn(c *sqlite3.Conn) error {
	busy := false
	return c.Trace(sqlite3.TRACE_STMT, func(_ sqlite3.TraceEvent, _, arg2 any) error {
		sql, _ := arg2.(string)
		if busy || !plainProbe.on || strings.HasPrefix(sql, "PRAGMA temp_store") || strings.HasPrefix(sql, "PRAGMA busy_timeout") {
			return nil
		}
		name := c.Filename("main")
		if name == nil {
			return nil
		}
		if ok, err := plain(name.String()); err != nil || !ok {
			return nil
		}
		busy = true
		defer func() { busy = false }()
		plainProbe.Lock()
		defer plainProbe.Unlock()
		plainProbe.seen++
		if temp, wait := pragmaInt(c, "temp_store"), pragmaInt(c, "busy_timeout"); temp != 2 || wait <= 0 {
			plainProbe.bad[filepath.Base(name.String())+": "+sql] = true
		}
		return nil
	})
}

// M4: integridad, conteos, checkpoint y recuperación de la base en claro llevan
// temp_store=MEMORY y busy_timeout.
func TestConexionesEnClaroDeMigrateLlevanPragmas(t *testing.T) {
	if !plainProbe.registered {
		sqlite3.AutoExtension(probeConn)
		plainProbe.registered = true
	}
	ctx := context.Background()
	var key Key
	key[0] = 1
	path := filepath.Join(t.TempDir(), "chats.db")
	db, err := openPlain(path, false)
	if err == nil {
		_, err = db.Exec("CREATE TABLE datos(v TEXT); INSERT INTO datos VALUES('sintético')")
		_ = db.Close()
	}
	if err != nil {
		t.Fatal(err)
	}
	original, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	plainProbe.seen, plainProbe.bad = 0, map[string]bool{}
	plainProbe.on = true
	defer func() { plainProbe.on = false }()

	// Primera pasada: migración normal. Segunda: cifrada junto a .plain.
	for i := 0; i < 2; i++ {
		if res, err := Migrate(ctx, path, key, Hooks{}); err != nil || res != Migrated {
			t.Fatalf("Migrate: %v, %v", res, err)
		}
		if err := os.WriteFile(path+".plain", original, 0600); err != nil {
			t.Fatal(err)
		}
	}
	// Tercera: solo queda .plain.
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if res, err := Migrate(ctx, path, key, Hooks{}); err != nil || res != Migrated {
		t.Fatalf("Migrate: %v, %v", res, err)
	}
	if plainProbe.seen == 0 {
		t.Fatal("la sonda no vio ninguna conexión en claro")
	}
	for stmt := range plainProbe.bad {
		t.Errorf("sin temp_store=MEMORY o busy_timeout: %s", stmt)
	}
}
