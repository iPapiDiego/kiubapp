package sync

import (
	"testing"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func TestHistoryInProgressFollowsInitialBlocks(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	e := &Engine{Store: s, Emit: func(string, any) {}}
	if e.HistoryInProgress() {
		t.Fatal("fresh engine marked history in progress")
	}
	e.Handle(&events.HistorySync{Data: &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_RECENT.Enum(), Progress: proto.Uint32(10),
	}})
	if !e.HistoryInProgress() {
		t.Fatal("initial block did not mark history in progress")
	}
	e.Handle(&events.HistorySync{Data: &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_FULL.Enum(), Progress: proto.Uint32(100),
	}})
	if e.HistoryInProgress() {
		t.Fatal("complete history still marked in progress")
	}
	if s.HistoryState() != "complete" {
		t.Fatalf("history state = %q", s.HistoryState())
	}
}
