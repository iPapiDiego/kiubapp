package sync

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
)

func strValue(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func TestClassifyContentTypes(t *testing.T) {
	photo := &waE2E.Message{ImageMessage: &waE2E.ImageMessage{}}
	cases := []struct {
		name    string
		message *waE2E.Message
		kind    string
		text    string
		caption string
		preview string
	}{
		{"group invite caption", &waE2E.Message{GroupInviteMessage: &waE2E.GroupInviteMessage{Caption: proto.String("Únete al grupo")}}, "group_invite", "", "Únete al grupo", "Únete al grupo"},
		{"group invite name", &waE2E.Message{GroupInviteMessage: &waE2E.GroupInviteMessage{GroupName: proto.String("Familia")}}, "group_invite", "", "Familia", "Familia"},
		{"group invite label", &waE2E.Message{GroupInviteMessage: &waE2E.GroupInviteMessage{}}, "group_invite", "", "", "Invitación a grupo"},
		{"live location", &waE2E.Message{LiveLocationMessage: &waE2E.LiveLocationMessage{Caption: proto.String("En camino")}}, "live_location", "", "En camino", "En camino"},
		{"live location label", &waE2E.Message{LiveLocationMessage: &waE2E.LiveLocationMessage{}}, "live_location", "", "", "Ubicación en vivo"},
		{"ptv caption", &waE2E.Message{PtvMessage: &waE2E.VideoMessage{Caption: proto.String("Mira esto")}}, "ptv", "", "Mira esto", "Mira esto"},
		{"ptv label", &waE2E.Message{PtvMessage: &waE2E.VideoMessage{}}, "ptv", "", "", "Videomensaje"},
		{"buttons text", &waE2E.Message{ButtonsMessage: &waE2E.ButtonsMessage{ContentText: proto.String("Elige una opción")}}, "text", "Elige una opción", "", "Elige una opción"},
		{"buttons label", &waE2E.Message{ButtonsMessage: &waE2E.ButtonsMessage{}}, "text", "Botones", "", "Botones"},
		{"list text", &waE2E.Message{ListMessage: &waE2E.ListMessage{Description: proto.String("Opciones disponibles")}}, "text", "Opciones disponibles", "", "Opciones disponibles"},
		{"list label", &waE2E.Message{ListMessage: &waE2E.ListMessage{}}, "text", "Lista", "", "Lista"},
		{"template text", &waE2E.Message{TemplateMessage: &waE2E.TemplateMessage{HydratedTemplate: &waE2E.TemplateMessage_HydratedFourRowTemplate{HydratedContentText: proto.String("Plantilla hola")}}}, "text", "Plantilla hola", "", "Plantilla hola"},
		{"template label", &waE2E.Message{TemplateMessage: &waE2E.TemplateMessage{}}, "text", "Plantilla", "", "Plantilla"},
		{"interactive text", &waE2E.Message{InteractiveMessage: &waE2E.InteractiveMessage{Body: &waE2E.InteractiveMessage_Body{Text: proto.String("Texto interactivo")}}}, "text", "Texto interactivo", "", "Texto interactivo"},
		{"interactive label", &waE2E.Message{InteractiveMessage: &waE2E.InteractiveMessage{}}, "text", "Mensaje interactivo", "", "Mensaje interactivo"},
		{"product body", &waE2E.Message{ProductMessage: &waE2E.ProductMessage{Body: proto.String("Camisa")}}, "product", "", "Camisa", "Camisa"},
		{"product label", &waE2E.Message{ProductMessage: &waE2E.ProductMessage{}}, "product", "", "", "Producto"},
		{"order text", &waE2E.Message{OrderMessage: &waE2E.OrderMessage{Message: proto.String("Pedido listo")}}, "order", "", "Pedido listo", "Pedido listo"},
		{"order label", &waE2E.Message{OrderMessage: &waE2E.OrderMessage{}}, "order", "", "", "Pedido"},
		{"contacts array", &waE2E.Message{ContactsArrayMessage: &waE2E.ContactsArrayMessage{DisplayName: proto.String("Ana")}}, "contact", "", "", "Contacto"},
		{"newsletter invite", &waE2E.Message{NewsletterAdminInviteMessage: &waE2E.NewsletterAdminInviteMessage{Caption: proto.String("Sigue el canal")}}, "newsletter_invite", "", "Sigue el canal", "Sigue el canal"},
		{"newsletter invite label", &waE2E.Message{NewsletterAdminInviteMessage: &waE2E.NewsletterAdminInviteMessage{}}, "newsletter_invite", "", "", "Invitación a canal"},
		{"poll v2", &waE2E.Message{PollCreationMessageV2: &waE2E.PollCreationMessage{}}, "poll", "", "", "Encuesta"},
		{"poll v3", &waE2E.Message{PollCreationMessageV3: &waE2E.PollCreationMessage{}}, "poll", "", "", "Encuesta"},
		{"poll v4 wrapper", &waE2E.Message{PollCreationMessageV4: &waE2E.FutureProofMessage{Message: &waE2E.Message{PollCreationMessage: &waE2E.PollCreationMessage{}}}}, "poll", "", "", "Encuesta"},
		{"poll v5", &waE2E.Message{PollCreationMessageV5: &waE2E.PollCreationMessage{}}, "poll", "", "", "Encuesta"},
		{"poll v6", &waE2E.Message{PollCreationMessageV6: &waE2E.PollCreationMessage{}}, "poll", "", "", "Encuesta"},
		{"associated child", &waE2E.Message{AssociatedChildMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{Conversation: proto.String("hijo")}}}, "text", "hijo", "", "hijo"},
		{"future proof mention", &waE2E.Message{GroupMentionedMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{Conversation: proto.String("mención")}}}, "text", "mención", "", "mención"},
		{"event name", &waE2E.Message{EventMessage: &waE2E.EventMessage{Name: proto.String("Fiesta")}}, "event", "", "Fiesta", "Fiesta"},
		{"image caption", &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Caption: proto.String("pie")}}, "image", "", "pie", "pie"},
		{"view once photo", &waE2E.Message{ViewOnceMessage: &waE2E.FutureProofMessage{Message: photo}}, "image", "", "", "Visualización única"},
	}
	e := Engine{}
	info := types.MessageInfo{MessageSource: types.MessageSource{Chat: types.NewJID("123", types.DefaultUserServer)}, ID: "m1", Timestamp: time.Unix(1, 0)}
	for _, tc := range cases {
		classified := classifyMessage(tc.message)
		if classified.Ignored || classified.Kind != tc.kind || strValue(classified.Text) != tc.text || strValue(classified.Caption) != tc.caption || classified.Preview != tc.preview {
			t.Fatalf("%s: unexpected classification %+v", tc.name, classified)
		}
		if got := preview(tc.message); got != tc.preview {
			t.Fatalf("%s: preview = %q", tc.name, got)
		}
		mapped := e.mapMessage(info, tc.message)
		if mapped.Kind != tc.kind || strValue(mapped.Text) != tc.text || strValue(mapped.Caption) != tc.caption {
			t.Fatalf("%s: mapMessage = %+v", tc.name, mapped)
		}
	}
}

func TestClassifyNonContentTypes(t *testing.T) {
	cases := []struct {
		name    string
		message *waE2E.Message
	}{
		{"sender key", &waE2E.Message{SenderKeyDistributionMessage: &waE2E.SenderKeyDistributionMessage{}}},
		{"fast ratchet key", &waE2E.Message{FastRatchetKeySenderKeyDistributionMessage: &waE2E.SenderKeyDistributionMessage{}}},
		{"message context", &waE2E.Message{MessageContextInfo: &waE2E.MessageContextInfo{}}},
		{"pin in chat", &waE2E.Message{PinInChatMessage: &waE2E.PinInChatMessage{}}},
		{"keep in chat", &waE2E.Message{KeepInChatMessage: &waE2E.KeepInChatMessage{}}},
		{"poll update", &waE2E.Message{PollUpdateMessage: &waE2E.PollUpdateMessage{}}},
		{"enc reaction", &waE2E.Message{EncReactionMessage: &waE2E.EncReactionMessage{}}},
		{"enc event response", &waE2E.Message{EncEventResponseMessage: &waE2E.EncEventResponseMessage{}}},
		{"album header", &waE2E.Message{AlbumMessage: &waE2E.AlbumMessage{}}},
		{"sticker sync", &waE2E.Message{StickerSyncRmrMessage: &waE2E.StickerSyncRMRMessage{}}},
		{"group root key", &waE2E.Message{GroupRootKeyShare: &waE2E.GroupRootKeyShare{}}},
		{"scheduled call", &waE2E.Message{ScheduledCallCreationMessage: &waE2E.ScheduledCallCreationMessage{}}},
	}
	for _, tc := range cases {
		classified := classifyMessage(tc.message)
		if !classified.Ignored || classified.Kind != "" {
			t.Fatalf("%s: must be ignored, got %+v", tc.name, classified)
		}
		if !isControlMessage(tc.message) {
			t.Fatalf("%s: must be control", tc.name)
		}
	}
	for _, tc := range []struct {
		name    string
		message *waE2E.Message
		kind    string
	}{
		{"image with context metadata", &waE2E.Message{ImageMessage: &waE2E.ImageMessage{}, MessageContextInfo: &waE2E.MessageContextInfo{}}, "image"},
		{"text with sender key", &waE2E.Message{Conversation: proto.String("hola"), SenderKeyDistributionMessage: &waE2E.SenderKeyDistributionMessage{}}, "text"},
	} {
		classified := classifyMessage(tc.message)
		if classified.Ignored || classified.Kind != tc.kind {
			t.Fatalf("%s: content must win, got %+v", tc.name, classified)
		}
	}
}

func TestIgnoredMessagesAreNotStoredOrCounted(t *testing.T) {
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	e := Engine{Store: s, Emit: func(string, any) {}}
	group := types.NewJID("123", types.GroupServer)
	sender := types.NewJID("51912942303", types.DefaultUserServer)
	info := func(id string, ts int64) types.MessageInfo {
		return types.MessageInfo{
			MessageSource: types.MessageSource{Chat: group, Sender: sender, IsGroup: true},
			ID:            id, Timestamp: time.Unix(ts, 0),
		}
	}
	e.Handle(&events.Message{Info: info("real", 100), Message: &waE2E.Message{Conversation: proto.String("hola grupo")}})
	for i, ignored := range []*waE2E.Message{
		{SenderKeyDistributionMessage: &waE2E.SenderKeyDistributionMessage{}},
		{MessageContextInfo: &waE2E.MessageContextInfo{}},
		{AlbumMessage: &waE2E.AlbumMessage{}},
		{PinInChatMessage: &waE2E.PinInChatMessage{}},
		{KeepInChatMessage: &waE2E.KeepInChatMessage{}},
		{PollUpdateMessage: &waE2E.PollUpdateMessage{}},
		{EncReactionMessage: &waE2E.EncReactionMessage{}},
		{EncEventResponseMessage: &waE2E.EncEventResponseMessage{}},
	} {
		id := "ignored-" + string(rune('a'+i))
		e.Handle(&events.Message{Info: info(id, int64(200+i)), Message: ignored})
		if _, err := s.GetMessage(group.String(), id); err == nil {
			t.Fatalf("%s stored", id)
		}
	}
	chat, err := s.Get(group.String())
	if err != nil || chat.Last == nil || chat.Last.ID != "real" || chat.Last.Preview != "hola grupo" || chat.Unread != 1 {
		t.Fatalf("ignored messages changed chat: %+v, %v", chat, err)
	}
	e.Handle(historyChunk(
		webEntry("hist-real", 100, &waE2E.Message{Conversation: proto.String("historial")}),
		webEntry("hist-album", 300, &waE2E.Message{AlbumMessage: &waE2E.AlbumMessage{}}),
	))
	chat, err = s.Get(group.String())
	if err != nil || chat.Last == nil || chat.Last.ID != "real" || chat.Last.Preview != "hola grupo" {
		t.Fatalf("history counted ignored message: %+v, %v", chat, err)
	}
	if _, err = s.GetMessage(group.String(), "hist-album"); err == nil {
		t.Fatal("history stored ignored message")
	}
}
