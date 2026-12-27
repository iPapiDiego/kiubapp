package securedb_test

import (
	"context"
	"errors"
	"fmt"
	"os"
	"sync"
	"testing"

	"whatsapp-app/sidecar/internal/securedb"
)

func TestRevisionRenombradoYRespaldoNoPisanDestino(t *testing.T) {
	for step, suffix := range map[string]string{"keep-original": ".plain", "activate": ""} {
		t.Run(step, func(t *testing.T) {
			base := newClosed(t, 8)
			contents := []byte("destino existente")
			_, err := securedb.Migrate(context.Background(), base.path, testKey(), securedb.Hooks{Step: func(s string) error {
				if s == step {
					return os.WriteFile(base.path+suffix, contents, 0600)
				}
				return nil
			}})
			if !errors.Is(err, securedb.ErrConflict) {
				t.Fatalf("conflicto esperado: %v", err)
			}
			got, err := os.ReadFile(base.path + suffix)
			must(t, err)
			if string(got) != string(contents) {
				t.Fatal("se pisó el destino")
			}
			original := base.path
			if step == "activate" {
				original += ".plain"
			}
			if !plainHas(t, original, base.want) {
				t.Fatal("se perdió el original")
			}
		})
	}
}

func TestRevisionRecuperaNombresDelMismoArchivo(t *testing.T) {
	base := newClosed(t, 25)
	if err := os.Link(base.path, base.path+".plain"); err != nil {
		t.Skipf("enlaces duros no disponibles: %v", err)
	}
	result, err := securedb.Migrate(context.Background(), base.path, testKey(), securedb.Hooks{})
	must(t, err)
	if result != securedb.Migrated {
		t.Fatalf("resultado: %v", result)
	}
	assertMigrated(t, base, testKey())
}

func TestRevisionAperturasSimultaneasConYSinWAL(t *testing.T) {
	_, path, initial := openNew(t, securedb.Options{WAL: true, MaxConns: 1})
	exec(t, initial, "CREATE TABLE cargas(id TEXT PRIMARY KEY)")
	must(t, initial.Close())
	const workers = 8
	var wg sync.WaitGroup
	ready := make(chan struct{})
	errs := make(chan error, workers)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			<-ready
			db, err := securedb.Open(path, testKey(), securedb.Options{WAL: id%2 == 0, MaxConns: 2})
			if err != nil {
				errs <- err
				return
			}
			defer db.Close()
			for n := 0; n < 20; n++ {
				if _, err = db.Exec("INSERT INTO cargas(id) VALUES (?)", fmt.Sprintf("%d-%d", id, n)); err != nil {
					errs <- err
					return
				}
			}
		}(i)
	}
	close(ready)
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Error(err)
	}
	if t.Failed() {
		return
	}
	db, err := securedb.Open(path, testKey(), securedb.Options{ReadOnly: true})
	must(t, err)
	defer db.Close()
	var n int
	must(t, db.QueryRow("SELECT count(*) FROM cargas").Scan(&n))
	if n != workers*20 {
		t.Fatalf("filas: %d", n)
	}
	var integrity string
	must(t, db.QueryRow("PRAGMA integrity_check").Scan(&integrity))
	if integrity != "ok" {
		t.Fatalf("integridad: %s", integrity)
	}
}
