package store

import "testing"

func TestHistoryMarkerAndAnchors(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if s.HistoryState() != "missing" {
		t.Fatal("missing marker")
	}
	for _, m := range []Message{{ID: "new", ChatJID: "1@s.whatsapp.net", Timestamp: 20}, {ID: "old", ChatJID: "1@s.whatsapp.net", Timestamp: 10}, {ID: "other", ChatJID: "2@s.whatsapp.net", Timestamp: 15}} {
		if err = s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	anchors, err := s.HistoryAnchors(10)
	if err != nil || len(anchors) != 2 {
		t.Fatal("anchor count")
	}
	found := false
	for _, m := range anchors {
		if m.ID == "old" {
			found = true
		}
	}
	if !found {
		t.Fatal("oldest anchor missing")
	}
	if err = s.SetHistoryState("partial"); err != nil || s.HistoryState() != "partial" {
		t.Fatal("partial marker")
	}
	if err = s.SetHistoryState("complete"); err != nil || s.HistoryState() != "complete" {
		t.Fatal("complete marker")
	}
	if err = s.SetHistoryState("partial"); err != nil || s.HistoryState() != "complete" {
		t.Fatal("complete regressed")
	}
}
