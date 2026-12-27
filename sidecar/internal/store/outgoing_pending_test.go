package store

import (
	"context"
	"errors"
	"fmt"
	"testing"
)

func TestClearContextClearsPollVotesAndStickerLibrary(t *testing.T) {
	s := pollStore(t)
	chat := "111@s.whatsapp.net"
	if _, err := s.PutPollVote(chat, "P1", "me", [][]byte{pollHash("A")}, 1, true); err != nil {
		t.Fatal(err)
	}
	st, err := s.PutSticker([]byte("sticker-data"), 512, 512, false, true, 100)
	if err != nil || !st.Saved || len(st.ID) != 64 {
		t.Fatalf("sticker: %+v %v", st, err)
	}
	if err := s.ClearContext(context.Background()); err != nil {
		t.Fatal(err)
	}
	var votes, stickers int
	if err := s.db.QueryRow("SELECT COUNT(*) FROM poll_votes").Scan(&votes); err != nil || votes != 0 {
		t.Fatalf("votos restantes: %d %v", votes, err)
	}
	if err := s.db.QueryRow("SELECT COUNT(*) FROM sticker_library").Scan(&stickers); err != nil || stickers != 0 {
		t.Fatalf("stickers restantes: %d %v", stickers, err)
	}
	if _, _, err := s.GetSticker(st.ID); !errors.Is(err, ErrStickerNotFound) {
		t.Fatalf("GetSticker tras ClearContext: %v", err)
	}
	if _, err := s.GetMessage(chat, "P1"); err == nil {
		t.Fatal("mensaje restante tras ClearContext")
	}
}

func TestStickerLibraryLimitsAndSavedFlag(t *testing.T) {
	s, err := OpenWithKey(t.TempDir(), TestKey())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	ids := make([]string, 0, 110)
	for i := 0; i < 110; i++ {
		st, err := s.PutSticker([]byte(fmt.Sprintf("saved-%03d", i)), uint32(i+1), 512, false, true, int64(i+1))
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, st.ID)
	}
	saved, recent, err := s.ListStickers()
	if err != nil {
		t.Fatal(err)
	}
	if len(saved) != MaxSavedStickers || len(recent) != MaxRecentStickers {
		t.Fatalf("guardados %d recientes %d", len(saved), len(recent))
	}
	if recent[0].ID != ids[109] || recent[len(recent)-1].ID != ids[70] {
		t.Fatalf("orden de recientes inesperado: %s ... %s", recent[0].ID, recent[len(recent)-1].ID)
	}
	if !recent[0].Saved || recent[0].Width != 110 {
		t.Fatalf("metadatos: %+v", recent[0])
	}
	if err := s.SetStickerSaved(ids[109], false); err != nil {
		t.Fatal(err)
	}
	saved, _, err = s.ListStickers()
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range saved {
		if item.ID == ids[109] || !item.Saved {
			t.Fatalf("guardado que no debía estar: %+v", item)
		}
	}
	if err := s.SetStickerSaved(ids[0], false); err != nil {
		t.Fatal(err)
	}
	if err := s.SetStickerSaved("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", true); !errors.Is(err, ErrStickerNotFound) {
		t.Fatalf("id inexistente: %v", err)
	}
	data, got, err := s.GetSticker(ids[0])
	if err != nil || string(data) != "saved-000" || got.Saved || got.Width != 1 {
		t.Fatalf("GetSticker: %q %+v %v", data, got, err)
	}
}

func TestPollVotesCleanedOnDeleteForMeDiscardFailedAndDelete(t *testing.T) {
	s := pollStore(t)
	chat := "111@s.whatsapp.net"
	if _, err := s.PutPollVote(chat, "P1", "me", [][]byte{pollHash("A")}, 1, true); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.DeleteForMe(chat, "P1"); err != nil {
		t.Fatal(err)
	}
	if n := countVotes(t, s, chat, "P1"); n != 0 {
		t.Fatalf("DeleteForMe dejó %d votos", n)
	}
	failed := "failed"
	client := "a4d278af-4338-4c13-9861-8902f7d0f40e"
	m := Message{ID: "P2", ChatJID: chat, SenderJID: chat, FromMe: true, Kind: "poll", Timestamp: 20, Status: &failed, ClientID: client,
		Poll: &Poll{Question: "¿Otra?", Options: []PollOption{{Name: "A"}, {Name: "B"}}, Multiple: true}}
	if err := s.PutMessage(m); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PutPollVote(chat, "P2", "me", [][]byte{pollHash("B")}, 2, true); err != nil {
		t.Fatal(err)
	}
	if _, removed, err := s.DeleteFailed(chat, client); err != nil || !removed {
		t.Fatalf("DeleteFailed: %v %v", removed, err)
	}
	if n := countVotes(t, s, chat, "P2"); n != 0 {
		t.Fatalf("DeleteFailed dejó %d votos", n)
	}
	m.ID = "P3"
	m.ClientID = "b4d278af-4338-4c13-9861-8902f7d0f40e"
	if err := s.PutMessage(m); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PutPollVote(chat, "P3", "me", [][]byte{pollHash("A")}, 3, true); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(chat); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := s.db.QueryRow("SELECT COUNT(*) FROM poll_votes WHERE chat_jid=?", chat).Scan(&n); err != nil || n != 0 {
		t.Fatalf("Delete dejó %d votos %v", n, err)
	}
}

func countVotes(t *testing.T, s *Store, chat, id string) int {
	t.Helper()
	var n int
	if err := s.db.QueryRow("SELECT COUNT(*) FROM poll_votes WHERE chat_jid=? AND message_id=?", chat, id).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestPutMessageDeletedRevokesRichFieldsAndVotes(t *testing.T) {
	s := pollStore(t)
	chat := "111@s.whatsapp.net"
	if _, err := s.PutPollVote(chat, "P1", "me", [][]byte{pollHash("A")}, 1, true); err != nil {
		t.Fatal(err)
	}
	m, err := s.GetMessage(chat, "P1")
	if err != nil {
		t.Fatal(err)
	}
	m.Kind = "deleted"
	if err := s.PutMessage(m); err != nil {
		t.Fatal(err)
	}
	got, err := s.GetMessage(chat, "P1")
	if err != nil || got.Poll != nil || got.Location != nil || got.Contacts != nil {
		t.Fatalf("campos ricos tras borrar: %+v %v", got, err)
	}
	if n := countVotes(t, s, chat, "P1"); n != 0 {
		t.Fatalf("borrar dejó %d votos", n)
	}
}

func TestMigrateOutgoingOnExistingDatabase(t *testing.T) {
	dir := t.TempDir()
	s, err := OpenWithKey(dir, TestKey())
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec(`DROP TABLE poll_votes; DROP TABLE sticker_library`); err != nil {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = OpenWithKey(dir, TestKey())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	chat := "111@s.whatsapp.net"
	m := Message{ID: "P1", ChatJID: chat, SenderJID: chat, Kind: "poll", Timestamp: 10,
		Poll: &Poll{Question: "¿Qué?", Options: []PollOption{{Name: "A"}, {Name: "B"}}, Multiple: true}}
	if err = s.PutMessage(m); err != nil {
		t.Fatal(err)
	}
	if _, err = s.PutPollVote(chat, "P1", "me", [][]byte{pollHash("A")}, 1, true); err != nil {
		t.Fatal(err)
	}
	st, err := s.PutSticker([]byte("nuevo"), 512, 512, false, true, 0)
	if err != nil || !st.Saved {
		t.Fatalf("sticker migrado: %+v %v", st, err)
	}
}

func TestPollVoteSingleChoiceAndAliasRekey(t *testing.T) {
	s := pollStore(t)
	lidChat := "999@lid"
	pn := "111@s.whatsapp.net"
	lid := "999@lid"
	// La encuesta existente permite varias; se crea una de una sola respuesta.
	single := Message{ID: "S1", ChatJID: pn, SenderJID: pn, Kind: "poll", Timestamp: 11,
		Poll: &Poll{Question: "¿Una?", Options: []PollOption{{Name: "A"}, {Name: "B"}}, Multiple: false}}
	if err := s.PutMessage(single); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PutPollVote(pn, "S1", lid, [][]byte{pollHash("A"), pollHash("B")}, 10, false); !errors.Is(err, ErrInvalidVote) {
		t.Fatalf("varias respuestas en encuesta única: %v", err)
	}
	if _, err := s.PutPollVote(pn, "S1", lid, [][]byte{pollHash("B")}, 200, false); err != nil {
		t.Fatal(err)
	}
	got, _ := s.GetMessage(pn, "S1")
	if got.Poll.Options[0].Votes != 0 || got.Poll.Options[1].Votes != 1 || got.Poll.Voters != 1 {
		t.Fatalf("voto único: %+v", got.Poll)
	}
	// Misma persona con LID y número: al descubrir la equivalencia cuenta una vez.
	if _, err := s.MergeChat(lidChat, pn); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PutPollVote(pn, "S1", pn, [][]byte{pollHash("A")}, 100, false); err != nil {
		t.Fatal(err)
	}
	got, _ = s.GetMessage(pn, "S1")
	if got.Poll.Options[0].Votes != 0 || got.Poll.Options[1].Votes != 1 || got.Poll.Voters != 1 {
		t.Fatalf("tras alias: %+v", got.Poll)
	}
	if _, err := s.PutPollVote(pn, "S1", lid, [][]byte{pollHash("A")}, 300, false); err != nil {
		t.Fatal(err)
	}
	got, _ = s.GetMessage(pn, "S1")
	if got.Poll.Options[0].Votes != 1 || got.Poll.Options[1].Votes != 0 || got.Poll.Voters != 1 {
		t.Fatalf("cambio de voto con LID: %+v", got.Poll)
	}
}
