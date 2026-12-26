package waclient

import "testing"

func TestAccountEpochUnavailableDuringAccountCleanup(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	first, err := c.AccountEpoch()
	if err != nil || first == "" {
		t.Fatal("epoch unavailable")
	}
	c.operations.block()
	if _, err = c.AccountEpoch(); err == nil {
		t.Fatal("epoch returned during logout")
	}
}
