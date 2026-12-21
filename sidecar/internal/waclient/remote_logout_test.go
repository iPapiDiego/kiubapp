package waclient

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/store"
)

func TestRemoteLogoutClearsAccountButOtherConnectionFailuresDoNot(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	if _, err := c.chats.Update("1@s.whatsapp.net", func(chat *store.Chat) { chat.Unread = 1 }); err != nil {
		t.Fatal(err)
	}
	if err := c.chats.SetHistoryState("complete"); err != nil {
		t.Fatal(err)
	}
	avatar := filepath.Join(c.dataDir, "avatars", "fixture")
	if err := os.MkdirAll(filepath.Dir(avatar), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(avatar, []byte("fixture"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := c.db.Exec(`INSERT INTO whatsmeow_lid_map(lid,pn) VALUES('lid','pn')`); err != nil {
		t.Fatal(err)
	}
	c.onEvent(&events.LoggedOut{OnConnect: true, Reason: events.ConnectFailureServiceUnavailable})
	if _, err := c.chats.Get("1@s.whatsapp.net"); err != nil {
		t.Fatal("temporary failure deleted chats")
	}
	c.onEvent(&events.LoggedOut{OnConnect: true, Reason: events.ConnectFailureLoggedOut})
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		c.mu.Lock()
		busy := c.loggingOut
		c.mu.Unlock()
		if !busy {
			break
		}
		time.Sleep(time.Millisecond)
	}
	if c.State() != "logged_out" {
		t.Fatal("remote logout not completed")
	}
	if _, err := c.chats.Get("1@s.whatsapp.net"); err == nil {
		t.Fatal("chat survived unlink")
	}
	if c.chats.HistoryState() == "complete" {
		t.Fatal("history marker survived unlink")
	}
	if _, err := os.Stat(avatar); !os.IsNotExist(err) {
		t.Fatal("avatar survived unlink")
	}
	var count int
	if err := c.db.QueryRow(`SELECT COUNT(*) FROM whatsmeow_lid_map`).Scan(&count); err != nil || count != 0 {
		t.Fatal("session mapping survived unlink")
	}
}

func TestEventsFromPreviousConnectionAreIgnored(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	old := c.eventEpoch
	if err := c.remoteLogout(); err != nil {
		t.Fatal(err)
	}
	c.onConnectionEvent(old, &events.Connected{})
	if c.State() != "logged_out" {
		t.Fatal("old connection changed the new account state")
	}
}
