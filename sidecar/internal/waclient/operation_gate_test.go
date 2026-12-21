package waclient

import (
	"context"
	"testing"
	"time"
)

func TestLogoutGateCancelsAndDrainsOperations(t *testing.T) {
	gate := newOperationGate(context.Background())
	ctx, done, ok := gate.start()
	if !ok {
		t.Fatal("operation rejected")
	}
	result := make(chan error, 1)
	go func() { result <- gate.stop(time.Second) }()
	select {
	case <-ctx.Done():
	case <-time.After(time.Second):
		t.Fatal("operation not cancelled")
	}
	if _, _, ok := gate.start(); ok {
		t.Fatal("operation accepted during logout")
	}
	select {
	case <-result:
		t.Fatal("logout did not wait for operation")
	default:
	}
	done()
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	if _, _, ok := gate.start(); ok {
		t.Fatal("gate reopened prematurely")
	}
	gate.reset()
	_, done, ok = gate.start()
	if !ok {
		t.Fatal("gate did not reopen")
	}
	done()
}

func TestLogoutGateTimeoutDoesNotOpenGate(t *testing.T) {
	gate := newOperationGate(context.Background())
	_, done, _ := gate.start()
	defer done()
	if err := gate.stop(time.Millisecond); err == nil {
		t.Fatal("expected deadline")
	}
	if _, _, ok := gate.start(); ok {
		t.Fatal("gate opened after timeout")
	}
}
