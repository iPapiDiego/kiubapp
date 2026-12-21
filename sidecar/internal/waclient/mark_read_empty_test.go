package waclient

import "testing"

func TestExhaustedEmptyUnreadClearsOnlySnapshot(t *testing.T) {
	if got := remainingUnread(3, 3, 0, true); got != 0 {
		t.Fatalf("got %d unread, want 0", got)
	}
	if got := remainingUnread(4, 3, 0, true); got != 4 {
		t.Fatalf("discarded newly arrived unread: %d", got)
	}
}
