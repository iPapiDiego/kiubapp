package store

import (
	"fmt"
	"strings"
	"testing"
)

func TestDraftPersistenceAndDeletion(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	want := Draft{ChatJID: "1@s.whatsapp.net", Text: "hola @Ana", Mentions: []DraftMention{{Start: 5, End: 9, Label: "@Ana", JID: "2@s.whatsapp.net"}}}
	if err = s.PutDraft(want); err != nil {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	got, err := s.GetDraft(want.ChatJID)
	if err != nil || got == nil || got.Text != want.Text || len(got.Mentions) != 1 || got.Mentions[0] != want.Mentions[0] {
		t.Fatal("draft was not preserved")
	}
	if err = s.DeleteDraft(want.ChatJID); err != nil {
		t.Fatal(err)
	}
	got, err = s.GetDraft(want.ChatJID)
	if err != nil || got != nil {
		t.Fatal("draft was not deleted")
	}
}

func TestDraftLimitsAndEviction(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err = s.PutDraft(Draft{ChatJID: "x", Text: strings.Repeat("a", 65537)}); err == nil {
		t.Fatal("accepted oversized text")
	}
	if err = s.PutDraft(Draft{ChatJID: "x", Text: "a", Mentions: make([]DraftMention, 51)}); err == nil {
		t.Fatal("accepted too many mentions")
	}
	for i := 0; i < 501; i++ {
		if err = s.PutDraft(Draft{ChatJID: fmt.Sprint(i), Text: "a"}); err != nil {
			t.Fatal(err)
		}
	}
	got, err := s.GetDraft("0")
	if err != nil || got != nil {
		t.Fatal("oldest draft was not evicted")
	}
	got, err = s.GetDraft("500")
	if err != nil || got == nil {
		t.Fatal("latest draft missing")
	}
}

func TestDraftInvalidMentionAndAccountClear(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	d := Draft{ChatJID: "1@s.whatsapp.net", Text: "👋 @Ana", Mentions: []DraftMention{{Start: 3, End: 7, Label: "@Ana", JID: "2@s.whatsapp.net"}}}
	if err = s.PutDraft(d); err != nil {
		t.Fatal(err)
	}
	bad := d
	bad.Mentions = []DraftMention{{Start: 0, End: 7, Label: "@Ana", JID: "2@s.whatsapp.net"}}
	if err = s.PutDraft(bad); err == nil {
		t.Fatal("accepted invalid mention span")
	}
	if err = s.Clear(); err != nil {
		t.Fatal(err)
	}
	got, err := s.GetDraft(d.ChatJID)
	if err != nil || got != nil {
		t.Fatal("account clear retained draft")
	}
}

func TestDraftAccountClearOverwritesPrivateText(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err = s.PutDraft(Draft{ChatJID: "1@s.whatsapp.net", Text: marker}); err != nil {
		t.Fatal(err)
	}
	if err = s.Clear(); err != nil {
		t.Fatal(err)
	}
	assertNoMarker(t, dir)
}

func TestDraftSchemaMigratesExistingDatabase(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.Update("1@s.whatsapp.net", func(c *Chat) { c.Name = "Example" }); err != nil {
		t.Fatal(err)
	}
	var version int
	if err = s.db.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec("DROP TABLE drafts"); err != nil {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	var after int
	if err = s.db.QueryRow("PRAGMA user_version").Scan(&after); err != nil || version != after {
		t.Fatal("migration changed legacy version")
	}
	chat, err := s.Get("1@s.whatsapp.net")
	if err != nil || chat.Name != "Example" {
		t.Fatal("migration changed existing chats")
	}
	if err = s.PutDraft(Draft{ChatJID: "1@s.whatsapp.net", Text: "draft"}); err != nil {
		t.Fatal(err)
	}
}
