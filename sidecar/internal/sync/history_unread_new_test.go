package sync

import (
	"google.golang.org/protobuf/proto"
	"testing"
	"whatsapp-app/sidecar/internal/store"
)

func TestHistoryUnreadSnapshotCases(t *testing.T) {
	for _, tc := range []struct {
		name     string
		initial  int
		reported uint32
		want     int
	}{{"contacto existente", 0, 7, 7}, {"leído en el móvil", 1, 0, 0}} {
		t.Run(tc.name, func(t *testing.T) {
			s, e := historyHarness(t)
			if _, err := s.Update(v2Ana.String(), func(c *store.Chat) { c.Unread = tc.initial }); err != nil {
				t.Fatal(err)
			}
			e.Handle(fullHistory(historyConversation(v2Ana.String(), tc.reported, 0, false, 0, webMessage("x", 100))))
			v2Unread(t, s, v2Ana, tc.want)
		})
	}
}
func TestHistoryUnreadTwoBlocks(t *testing.T) {
	s, e := historyHarness(t)
	e.Handle(fullHistory(historyConversation(v2Ana.String(), 0, 0, false, 0, webMessage("x", 100))))
	e.Handle(fullHistory(historyConversation(v2Ana.String(), 7, 0, false, 0, webMessage("y", 200))))
	v2Unread(t, s, v2Ana, 7)
}
func TestHistoryOwnLastClears62(t *testing.T) {
	s, e := historyHarness(t)
	own := webMessage("own", 200)
	own.Key.FromMe = proto.Bool(true)
	e.Handle(fullHistory(historyConversation(v2Ana.String(), 62, 0, false, 0, webMessage("old", 100), own)))
	v2Unread(t, s, v2Ana, 0)
}
