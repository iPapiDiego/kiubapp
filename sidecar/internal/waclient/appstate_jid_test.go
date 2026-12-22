package waclient

import (
	"context"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	wastore "go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

type fakeSettings struct {
	wastore.ChatSettingsStore
	found map[types.JID]bool
}

func (f fakeSettings) GetChatSettings(_ context.Context, jid types.JID) (types.LocalChatSettings, error) {
	return types.LocalChatSettings{Found: f.found[jid]}, nil
}

func TestAppStateUsesLIDAndEchoUpdatesSameChat(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	ctx := context.Background()
	pn := types.NewJID("51900000000", types.DefaultUserServer)
	lid := types.NewJID("777", types.HiddenUserServer)
	if err := c.container.LIDMap.PutLIDMapping(ctx, lid, pn); err != nil {
		t.Fatal(err)
	}
	device := c.container.NewDevice()
	device.LIDs = c.container.LIDMap
	device.ChatSettings = fakeSettings{found: map[types.JID]bool{}}
	if got := appStateJID(ctx, device, pn); got != pn {
		t.Fatal("unmigrated account without LID settings must use the phone", got)
	}
	device.ChatSettings = fakeSettings{found: map[types.JID]bool{lid: true}}
	if got := appStateJID(ctx, device, pn); got != lid {
		t.Fatal("LID settings ignored", got)
	}
	device.ChatSettings, device.LIDMigrationTimestamp = nil, 1
	group := types.NewJID("123", types.GroupServer)
	if appStateJID(ctx, device, pn) != lid || appStateJID(ctx, device, group) != group {
		t.Fatal("migrated account")
	}

	if _, err := c.chats.Update(pn.String(), func(*store.Chat) {}); err != nil {
		t.Fatal(err)
	}
	c.client = &whatsmeowConnection{whatsmeow.NewClient(device, nil)}
	var sent appstate.PatchInfo
	_, err := c.applyChatAction(ctx, pn, protocol.ChatArgs{Action: "pin"}, func(_ context.Context, p appstate.PatchInfo) error {
		sent = p
		return nil
	}, nil)
	c.client = &fakeConnection{}
	if err != nil || len(sent.Mutations) != 1 || sent.Mutations[0].Index[1] != lid.String() {
		t.Fatal("patch must target the LID", err)
	}

	end := time.Now().Add(time.Hour)
	c.syncer.Handle(&events.Mute{JID: lid, Action: &waSyncAction.MuteAction{Muted: proto.Bool(true), MuteEndTimestamp: proto.Int64(end.UnixMilli())}})
	chat, err := c.chats.Get(pn.String())
	if err != nil || !chat.Muted || !chat.Pinned || chat.MutedUntil != end.Unix() {
		t.Fatal("echo did not update the phone chat", err)
	}
	if _, err := c.chats.Get(lid.String()); err == nil {
		t.Fatal("duplicate LID chat created")
	}
}

func TestMuteTimerPublishesExpiry(t *testing.T) {
	upserts := make(chan store.Chat, 8)
	c := clientWithFake(t, &fakeConnection{}, func(event string, data any) {
		if event == "chat_upsert" {
			upserts <- data.(map[string]any)["chat"].(store.Chat)
		}
	})
	until := time.Now().Unix() + 2
	chat, err := c.chats.Update("1@s.whatsapp.net", func(chat *store.Chat) { chat.SetMute(true, until) })
	if err != nil {
		t.Fatal(err)
	}
	c.refreshMutes() // como al arrancar
	c.mutes.mu.Lock()
	at := c.mutes.at
	c.mutes.mu.Unlock()
	if at != chat.MutedUntil {
		t.Fatal("timer not scheduled", at)
	}
	select {
	case got := <-upserts:
		if got.Muted {
			t.Fatal("still muted")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no chat_upsert at expiry")
	}
}
