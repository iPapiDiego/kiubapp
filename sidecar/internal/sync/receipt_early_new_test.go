package sync

import (
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"testing"
)

func ownReceipt(e *Engine, chat types.JID, ids ...types.MessageID) {
	e.Handle(&events.Receipt{MessageSource: types.MessageSource{Chat: chat, Sender: v2Me, IsFromMe: true, IsGroup: chat.Server == types.GroupServer}, Type: types.ReceiptTypeRead, MessageIDs: ids})
}
func TestOwnReceiptBeforeMessageDoesNotCount(t *testing.T) {
	for _, chat := range []types.JID{v2Ana, v2AnaLID, v2Group} {
		t.Run(chat.String(), func(t *testing.T) {
			s, e, _ := v2Engine(t)
			ownReceipt(e, chat, "late")
			v2In(e, chat, v2Ana, "late", v2At(10), v2Text("hola"))
			v2Unread(t, s, e.Canonical(chat), 0)
		})
	}
}
func TestOwnReceiptBeforeLaterMessagePreservesPartial(t *testing.T) {
	s, e, _ := v2Engine(t)
	v2In(e, v2Ana, v2Ana, "older", v2At(10), v2Text("1"))
	v2In(e, v2Ana, v2Ana, "newer", v2At(30), v2Text("3"))
	ownReceipt(e, v2Ana, "late")
	v2In(e, v2Ana, v2Ana, "late", v2At(20), v2Text("2"))
	v2Unread(t, s, v2Ana, 1)
}
func TestOwnReceiptAcrossLIDMerge(t *testing.T) {
	s, e, _ := v2Engine(t)
	e.ResolvePN = nil
	e.ResolveLID = nil
	v2In(e, v2AnaLID, v2AnaLID, "m1", v2At(10), v2Text("1"))
	v2In(e, v2AnaLID, v2AnaLID, "m2", v2At(20), v2Text("2"))
	v2Wire(e)
	ownReceipt(e, v2Ana, "m1")
	v2Unread(t, s, v2Ana, 1)
}
func TestOldOwnReceiptDoesNotRegress(t *testing.T) {
	s, e := v2Three(t)
	ownReceipt(e, v2Ana, "m2")
	v2Unread(t, s, v2Ana, 1)
	ownReceipt(e, v2Ana, "m1")
	v2Unread(t, s, v2Ana, 1)
}

func TestEarlyReceiptSurvivesRestart(t *testing.T) {
	dir := t.TempDir()
	s, e, _ := v2Disk(t, dir)
	ownReceipt(e, v2Ana, "late")
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, e, _ = v2Disk(t, dir)
	defer s.Close()
	v2In(e, v2Ana, v2Ana, "late", v2At(10), v2Text("hola"))
	v2Unread(t, s, v2Ana, 0)
}
func TestEarlyReceiptSameSecondDoesNotReadOtherID(t *testing.T) {
	s, e, _ := v2Engine(t)
	v2In(e, v2Ana, v2Ana, "other", v2At(10), v2Text("otro"))
	ownReceipt(e, v2Ana, "late")
	v2In(e, v2Ana, v2Ana, "late", v2At(10), v2Text("leído"))
	v2Unread(t, s, v2Ana, 1)
}
func TestEarlyReceiptBeforeHistory(t *testing.T) {
	s, e, _ := v2Engine(t)
	ownReceipt(e, v2Ana, "late")
	h := historyConversation(v2Ana.String(), 4, 0, false, 0, webMessage("late", uint64(v2At(10))))
	e.Handle(fullHistory(h))
	v2Unread(t, s, v2Ana, 0)
}

func TestEarlyOldReceiptPreservesManualUnread(t *testing.T) {
	s, e, _ := v2Engine(t)
	v2In(e, v2Ana, v2Ana, "new", v2At(30), v2Text("nuevo"))
	ownReceipt(e, v2Ana, "new")
	e.Handle(&events.MarkChatAsRead{JID: v2Ana, Action: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(false)}})
	v2Unread(t, s, v2Ana, 1)
	ownReceipt(e, v2Ana, "late-old")
	v2Unread(t, s, v2Ana, 1)
	v2In(e, v2Ana, v2Ana, "late-old", v2At(10), v2Text("antiguo"))
	v2Unread(t, s, v2Ana, 1)
}

func TestEarlyReceiptMovedWhenAliasAppears(t *testing.T) {
	s, e, _ := v2Engine(t)
	e.ResolvePN = nil
	e.ResolveLID = nil
	ownReceipt(e, v2AnaLID, "late")
	v2Wire(e)
	v2In(e, v2Ana, v2Ana, "late", v2At(10), v2Text("hola"))
	v2Unread(t, s, v2Ana, 0)
}
