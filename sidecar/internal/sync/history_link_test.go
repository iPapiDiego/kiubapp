package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func linkBlock(typ waHistorySync.HistorySync_HistorySyncType, progress uint32, chat string) *events.HistorySync {
	return &events.HistorySync{Data: &waHistorySync.HistorySync{
		SyncType: typ.Enum(), Progress: proto.Uint32(progress),
		Conversations: []*waHistorySync.Conversation{{
			ID: proto.String(chat),
			Messages: []*waHistorySync.HistorySyncMsg{{Message: &waWeb.WebMessageInfo{
				Key:              &waCommon.MessageKey{ID: proto.String("m1")},
				MessageTimestamp: proto.Uint64(100),
				Message:          &waE2E.Message{Conversation: proto.String("hola")},
			}}},
		}},
	}}
}

func linkEngine(t *testing.T) (*Engine, *store.Store, *[]map[string]any) {
	t.Helper()
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	progress := &[]map[string]any{}
	e := &Engine{Store: s, Emit: func(name string, data any) {
		if name == "sync_progress" {
			*progress = append(*progress, data.(map[string]any))
		}
	}}
	t.Cleanup(e.ResetAccount)
	return e, s, progress
}

func TestPhaseEndIsNotShownAsFinished(t *testing.T) {
	e, s, progress := linkEngine(t)
	e.Handle(linkBlock(waHistorySync.HistorySync_INITIAL_BOOTSTRAP, 100, "34600000001@s.whatsapp.net"))
	last := (*progress)[len(*progress)-1]
	if last["percent"] != 0 || last["phase"] != "syncing" {
		t.Fatalf("progress = %v", last)
	}
	if m := s.HistoryMeta(); m.LastBlockAt == 0 || m.Percent != 0 {
		t.Fatalf("meta = %+v", m)
	}
	if s.HistoryState() == "complete" {
		t.Fatal("phase end marked history complete")
	}
}

func TestBlockResetsIdleButOnDemandDoesNot(t *testing.T) {
	e, s, _ := linkEngine(t)
	if err := s.AddHistoryIdle(time.Hour); err != nil {
		t.Fatal(err)
	}
	e.Handle(linkBlock(waHistorySync.HistorySync_ON_DEMAND, 0, "34600000001@s.whatsapp.net"))
	if s.HistoryMeta().Idle != time.Hour {
		t.Fatal("on demand answer reset the idle time")
	}
	e.Handle(linkBlock(waHistorySync.HistorySync_RECENT, 20, "34600000001@s.whatsapp.net"))
	if s.HistoryMeta().Idle != 0 {
		t.Fatal("initial block did not reset the idle time")
	}
}

func TestSameBlockTwiceDoesNotDuplicate(t *testing.T) {
	e, s, _ := linkEngine(t)
	block := linkBlock(waHistorySync.HistorySync_RECENT, 20, "34600000001@s.whatsapp.net")
	if !e.HistoryBlock(block) || !e.HistoryBlock(block) {
		t.Fatal("block not stored")
	}
	page, err := s.ListMessages("34600000001@s.whatsapp.net", 50, nil)
	if err != nil || len(page.Messages) != 1 {
		t.Fatalf("messages = %d %v", len(page.Messages), err)
	}
}

func TestOfficialChatIsNamedWhatsApp(t *testing.T) {
	e, s, _ := linkEngine(t)
	e.Handle(linkBlock(waHistorySync.HistorySync_RECENT, 20, "0@s.whatsapp.net"))
	c, err := s.Get("0@s.whatsapp.net")
	if err != nil || c.Name != "WhatsApp" {
		t.Fatalf("name = %q %v", c.Name, err)
	}
}
