package main

import (
	"testing"
	"time"
)

func TestRepeatedPrivacyClearDoesNotSuspendPool(t *testing.T) {
	pool := newAvatarPool(func(jid string) (*string, error) { return &jid, nil }, t.TempDir(), 4)
	defer pool.close()
	pool.clearVolatile()
	pool.clearVolatile()
	result := make(chan error, 1)
	pool.request("visible", func(_ *string, err error) { result <- err })
	select {
	case err := <-result:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("clear suspended requests")
	}
}
