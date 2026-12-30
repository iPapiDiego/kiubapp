package waclient

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"whatsapp-app/sidecar/internal/backup"
)

const fix2Aside = "antes-de-restaurar-20260101T000000Z"

func fix2Asides(t *testing.T, dir string) []string {
	t.Helper()
	found, err := filepath.Glob(filepath.Join(dir, "antes-de-restaurar-*"))
	if err != nil {
		t.Fatal(err)
	}
	return found
}

// fix2Open abre, comprueba resultado y chats activos, y cierra.
func fix2Open(t *testing.T, dir, outcome string, chats int) {
	t.Helper()
	c, err := fixOpen(dir)
	if err != nil {
		t.Fatalf("no abre: %v", err)
	}
	got := c.RestoreOutcome()
	c.Close()
	if got != outcome {
		t.Errorf("resultado %q, se esperaba %q", got, outcome)
	}
	if n := countChats(t, filepath.Join(dir, "chats.db")); n != chats {
		t.Errorf("chats activos: %d, se esperaban %d", n, chats)
	}
}

// F1 (N1): corte tras activar la copia y, además, copia dañada o ausente.
func TestF1CorteTrasActivarYCopiaInutil(t *testing.T) {
	breaks := map[string]func(path string) error{
		"dañada":  func(p string) error { return os.WriteFile(p, []byte("basura inventada"), 0600) },
		"ausente": os.Remove,
	}
	for name, breakCopy := range breaks {
		t.Run(name, func(t *testing.T) {
			dir := prepareRestore(t, false)
			cut := backup.Hooks{Step: func(step string) error {
				if step == "clear-request" {
					return errors.New("corte")
				}
				return nil
			}}
			if _, err := backup.Restore(context.Background(), dir, masterKey(), cut); err == nil {
				t.Fatal("no se cortó")
			}
			if err := breakCopy(filepath.Join(dir, "copia", "chats.db")); err != nil {
				t.Fatal(err)
			}

			fix2Open(t, dir, "failed", 3)
			aside := fix2Asides(t, dir)
			if len(aside) != 1 || countChats(t, filepath.Join(aside[0], "chats.db")) != 5 {
				t.Fatalf("no se conservó la apartada: %v", aside)
			}
			for _, mark := range []string{"restaurar", "restaurando.json"} {
				if _, err := os.Lstat(filepath.Join(dir, "copia", mark)); !errors.Is(err, os.ErrNotExist) {
					t.Errorf("quedó %s", mark)
				}
			}
			fix2Open(t, dir, "", 3)
			if again := fix2Asides(t, dir); len(again) != 1 {
				t.Errorf("se repitió la restauración: %v", again)
			}
		})
	}
}

// F2: la base volvió a su sitio pero su -wal se quedó en la apartada.
func TestF2WalSueltoEnLaApartadaNoPierdeMensajes(t *testing.T) {
	for name, withSHM := range map[string]bool{"solo wal": false, "wal y shm": true} {
		t.Run(name, func(t *testing.T) {
			dir := prepareRestore(t, true) // los chats 4 y 5 solo están en el -wal
			base := filepath.Join(dir, "chats.db")
			folder := filepath.Join(dir, fix2Aside)
			if err := os.Mkdir(folder, 0700); err != nil {
				t.Fatal(err)
			}
			if err := os.Rename(base+"-wal", filepath.Join(folder, "chats.db-wal")); err != nil {
				t.Fatal(err)
			}
			_ = os.Remove(base + "-shm")
			if withSHM {
				if err := os.WriteFile(filepath.Join(folder, "chats.db-shm"), make([]byte, 32768), 0600); err != nil {
					t.Fatal(err)
				}
			}
			pointer := filepath.Join(dir, "copia", "restaurando.json")
			if err := os.WriteFile(pointer, []byte(`{"folder":"`+fix2Aside+`"}`), 0600); err != nil {
				t.Fatal(err)
			}

			fix2Open(t, dir, "failed", 5)
			if _, err := os.Lstat(filepath.Join(folder, "chats.db-wal")); !errors.Is(err, os.ErrNotExist) {
				t.Error("el -wal sigue en la apartada")
			}
			fix2Open(t, dir, "", 5)
		})
	}
}

// F5: sin-clave-* y .apartando-* solo se borran si se borraron sesión y chats.
func TestF5PasoFallidoConservaLasApartadas(t *testing.T) {
	breaks := map[string]func(c *Client){
		"sesión":    func(c *Client) { c.db.Close() },
		"historial": func(c *Client) { c.chats.Close() },
	}
	for name, breakStep := range breaks {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			c := loggedInClient(t, dir)
			kept := []string{filepath.Join(dir, "sin-clave-inventada"), filepath.Join(dir, ".apartando-inventada")}
			for _, path := range kept {
				if err := os.Mkdir(path, 0700); err != nil {
					t.Fatal(err)
				}
			}
			breakStep(c)
			if err := c.purgeLocalData(true); err == nil {
				t.Fatal("se calló el paso fallido")
			}
			assertPresent(t, kept)
		})
	}
}

// F6: el cierre no deja temporales con datos de la cuenta.
func TestF6CierreBorraTemporales(t *testing.T) {
	dir := t.TempDir()
	c := loggedInClient(t, dir)
	temps := []string{filepath.Join(dir, ".cuenta-actual.nuevo"), filepath.Join(dir, ".data-generation.nuevo")}
	for _, path := range temps {
		if err := os.WriteFile(path, []byte("inventado"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := c.purgeLocalData(true); err != nil {
		t.Fatal(err)
	}
	assertGone(t, temps)
}
