package store

import "testing"

func TestAccountEpochPersistsAndChangesWhenAccountIsCleared(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	first, err := s.AccountEpoch()
	if err != nil || first == "" {
		t.Fatal("epoch missing")
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	again, err := s.AccountEpoch()
	if err != nil || first != again {
		t.Fatal("epoch changed after restart")
	}
	if err = s.Clear(); err != nil {
		t.Fatal(err)
	}
	next, err := s.AccountEpoch()
	if err != nil || next == first {
		t.Fatal("epoch did not change on logout")
	}
}
