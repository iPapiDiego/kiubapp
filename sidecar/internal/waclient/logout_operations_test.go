package waclient

import (
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/protocol"
)

func TestLogoutRejectsNewWorkAndWaitsForActiveWork(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	ctx, finish, ok := c.operations.start()
	if !ok {
		t.Fatal("start rejected")
	}
	completed := make(chan error, 1)
	if err := c.BeginLogout(func(err error) { completed <- err }); err != nil {
		t.Fatal(err)
	}
	select {
	case <-ctx.Done():
	case <-time.After(time.Second):
		t.Fatal("work was not cancelled")
	}
	result := make(chan error, 1)
	c.BeginConversation("messages_list", protocol.Conversation{}, func(_ any, err error) { result <- err })
	if err := <-result; err == nil {
		t.Fatal("new operation accepted during logout")
	}
	select {
	case <-completed:
		t.Fatal("logout completed before operation")
	default:
	}
	finish()
	if err := <-completed; err != nil {
		t.Fatal(err)
	}
}

func TestLogoutAndCloseDoNotDeadlock(t *testing.T) {
	c, err := Open(t.TempDir(), func(string, any) {})
	if err != nil {
		t.Fatal(err)
	}
	c.client = &fakeConnection{}
	_, finish, ok := c.operations.start()
	if !ok {
		t.Fatal("start rejected")
	}
	logout := make(chan error, 1)
	if err = c.BeginLogout(func(err error) { logout <- err }); err != nil {
		t.Fatal(err)
	}
	closed := make(chan struct{})
	go func() { c.Close(); close(closed) }()
	finish()
	select {
	case <-closed:
	case <-time.After(2 * time.Second):
		t.Fatal("Close deadlocked")
	}
	select {
	case <-logout:
	case <-time.After(time.Second):
		t.Fatal("logout deadlocked")
	}
}
