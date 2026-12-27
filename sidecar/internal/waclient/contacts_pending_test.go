package waclient

import (
	"context"
	"errors"
	"testing"

	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/vcard"
)

func TestContactsPreviewAndSendResolveLID(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	lid := types.NewJID("123456789012345", types.HiddenUserServer)
	pn := types.NewJID("5215512345678", types.DefaultUserServer)
	unresolved := types.NewJID("999888777666555", types.HiddenUserServer)
	c.syncer.ResolvePN = func(j types.JID) types.JID {
		if j.ToNonAD() == lid {
			return pn
		}
		return types.JID{}
	}
	c.syncer.Name = func(j types.JID) string {
		if j.ToNonAD() == lid || j.ToNonAD() == pn {
			return "Ana"
		}
		if j.ToNonAD() == unresolved {
			return "Sin número"
		}
		return ""
	}
	ctx := context.Background()
	raw, err := c.previewContacts(ctx, []string{lid.String(), unresolved.String(), pn.String()})
	if err != nil {
		t.Fatal(err)
	}
	contacts := raw.(map[string]any)["contacts"].([]contactPreview)
	if len(contacts) != 3 {
		t.Fatalf("contactos: %+v", contacts)
	}
	if contacts[0].JID != lid.String() || contacts[0].Name != "Ana" || contacts[0].Phone == nil || *contacts[0].Phone != "+5215512345678" {
		t.Fatalf("LID resuelto: %+v", contacts[0])
	}
	if contacts[1].JID != unresolved.String() || contacts[1].Phone != nil {
		t.Fatalf("LID sin resolver debe quedar null: %+v", contacts[1])
	}
	if contacts[2].Phone == nil || *contacts[2].Phone != "+5215512345678" {
		t.Fatalf("número directo: %+v", contacts[2])
	}
	if _, err := c.resolveContacts(ctx, []string{unresolved.String()}); !errors.Is(err, ErrInvalidArgs) {
		t.Fatalf("enviar a LID sin número: %v", err)
	}
	// Enviar contactos con LID construye la vCard con el número resuelto.
	f := &richFake{}
	args := richArgs(t, "send_contacts", map[string]any{
		"chat_jid": richDest, "client_id": richClientID, "jids": []string{lid.String(), pn.String()}, "reply_to": nil,
	})
	if _, err := c.sendRich(context.Background(), "send_contacts", destJID(), args, f.net()); err != nil {
		t.Fatal(err)
	}
	if len(f.sent) != 1 {
		t.Fatalf("envíos: %d", len(f.sent))
	}
	array := f.sent[0].GetContactsArrayMessage()
	if array == nil || len(array.GetContacts()) != 2 {
		t.Fatalf("cuerpo de contactos: %+v", f.sent[0])
	}
	card, ok := vcard.Parse(array.GetContacts()[0].GetVcard())
	if !ok || card.Name != "Ana" || card.Phones[0].WaID != pn.User || card.Phones[0].Number != "+"+pn.User {
		t.Fatalf("vCard con LID: %+v %v", card, ok)
	}
	row, err := c.chats.GetMessage(richDest, richMessageID)
	if err != nil || row.Kind != "contact" || len(row.Contacts) != 2 || row.Contacts[0].Phones[0].WaID != pn.User {
		t.Fatalf("fila de contactos: %+v %v", row, err)
	}
}

func TestContactsPreviewDirectNumberTooShortIsNotShareable(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	c.syncer.ResolvePN = nil
	c.syncer.Name = nil
	raw, err := c.previewContacts(context.Background(), []string{"222@s.whatsapp.net"})
	if err != nil {
		t.Fatal(err)
	}
	contacts := raw.(map[string]any)["contacts"].([]contactPreview)
	if len(contacts) != 1 || contacts[0].Phone != nil {
		t.Fatalf("número no compartible: %+v", contacts)
	}
}
