package sync

import (
	"testing"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

func block(typ waHistorySync.HistorySync_HistorySyncType, progress uint32) *events.HistorySync {
	return &events.HistorySync{Data: &waHistorySync.HistorySync{SyncType: typ.Enum(), Progress: proto.Uint32(progress)}}
}

func TestEarlyPhasesDoNotUseUpTheHistoryPercent(t *testing.T) {
	s, en, seen := captureEngine(t, nil)
	percent := func() any { return (*seen)[len(*seen)-1].data["percent"] }
	steps := []struct {
		typ            waHistorySync.HistorySync_HistorySyncType
		progress       uint32
		shown, persist int
	}{
		{waHistorySync.HistorySync_INITIAL_BOOTSTRAP, 100, 0, 0},
		{waHistorySync.HistorySync_RECENT, 100, 0, 0},
		{waHistorySync.HistorySync_FULL, 10, 10, 10},
		{waHistorySync.HistorySync_RECENT, 100, 10, 10},
		{waHistorySync.HistorySync_FULL, 60, 60, 60},
		{waHistorySync.HistorySync_FULL, 30, 60, 60},
		{waHistorySync.HistorySync_FULL, 100, 100, 100},
	}
	for i, step := range steps {
		en.HistoryBlock(block(step.typ, step.progress))
		if got := percent(); got != step.shown || s.HistoryMeta().Percent != step.persist {
			t.Fatalf("paso %d: emitido %v, guardado %d", i, got, s.HistoryMeta().Percent)
		}
	}
	if s.HistoryState() != "complete" {
		t.Fatalf("estado = %s", s.HistoryState())
	}
}
