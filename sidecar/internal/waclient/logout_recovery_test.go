package waclient

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func runLogout(t *testing.T, c *Client) error {
	t.Helper()
	result := make(chan error, 1)
	if err := c.BeginLogout(func(err error) { result <- err }); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-result:
		return err
	case <-time.After(15 * time.Second):
		t.Fatal("el cierre no terminó")
		return nil
	}
}

func assertUsable(t *testing.T, c *Client) {
	t.Helper()
	_, finish, ok := c.startOperation()
	if !ok {
		t.Fatal("las órdenes quedaron bloqueadas tras el cierre")
	}
	finish()
}

func TestLogoutNoSeBloqueaPorOperacionLenta(t *testing.T) {
	f := &fakeConnection{hasSession: true, logoutFn: func(context.Context) error { return nil }}
	c := clientWithFake(t, f, func(string, any) {})
	_, finish, ok := c.startOperation()
	if !ok {
		t.Fatal("operación rechazada")
	}
	defer finish()
	if err := runLogout(t, c); err != nil {
		t.Fatalf("error inesperado: %v", err)
	}
	if c.State() != "logged_out" {
		t.Fatal("no se cerró la sesión")
	}
	assertUsable(t, c)
}

func TestLogoutBorraLoEscritoPorUnaOperacionRezagada(t *testing.T) {
	f := &fakeConnection{hasSession: true, logoutFn: func(context.Context) error { return nil }}
	c := clientWithFake(t, f, func(string, any) {})
	ctx, finish, ok := c.startOperation()
	if !ok {
		t.Fatal("operación rechazada")
	}
	leftover := filepath.Join(c.dataDir, "avatars", "rezagado.png")
	go func() {
		defer finish()
		<-ctx.Done()
		time.Sleep(logoutDrainTimeout + logoutDrainTimeout/4)
		_ = os.MkdirAll(filepath.Dir(leftover), 0700)
		_ = os.WriteFile(leftover, []byte("x"), 0600)
	}()
	if err := runLogout(t, c); err != nil {
		t.Fatalf("error inesperado: %v", err)
	}
	if _, err := os.Stat(leftover); !os.IsNotExist(err) {
		t.Fatal("quedaron datos de la cuenta cerrada")
	}
}

func TestLogoutSinConexionBorraEnLocal(t *testing.T) {
	f := &fakeConnection{hasSession: true, logoutFn: func(context.Context) error { return errors.New("not connected") }}
	c := clientWithFake(t, f, func(string, any) {})
	if err := runLogout(t, c); !errors.Is(err, ErrRemoteLogout) {
		t.Fatalf("error inesperado: %v", err)
	}
	if !f.deleted || c.State() != "logged_out" {
		t.Fatal("no se borró la sesión local")
	}
	assertUsable(t, c)
}

func TestLogoutConFalloDeBorradoDejaLaAppUsable(t *testing.T) {
	f := &fakeConnection{hasSession: true, deleteErr: errors.New("fallo"), logoutFn: func(context.Context) error { return errors.New("not connected") }}
	c := clientWithFake(t, f, func(string, any) {})
	if err := runLogout(t, c); !errors.Is(err, ErrLocalDelete) {
		t.Fatalf("error inesperado: %v", err)
	}
	assertUsable(t, c)
	waitFor(t, func() bool { connects, _ := f.counts(); return connects == 1 })
}
