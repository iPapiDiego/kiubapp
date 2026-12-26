package protocol

import "testing"

func TestAccountEpochOnlyAcceptsEmptyArguments(t *testing.T) {
	if _, problem := Parse([]byte(`{"v":1,"id":"x","cmd":"account_epoch","args":{}}`)); problem != nil {
		t.Fatal("epoch rejected")
	}
	if _, problem := Parse([]byte(`{"v":1,"id":"x","cmd":"account_epoch","args":{"x":1}}`)); problem == nil {
		t.Fatal("unexpected arguments accepted")
	}
}
