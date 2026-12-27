package waclient

import (
	"context"
	"errors"
	"testing"

	"whatsapp-app/sidecar/internal/protocol"
)

func TestContactsPreviewWithoutDeviceDoesNotPanic(t *testing.T) {
	c, err := Open(t.TempDir(), func(string, any) {})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.Close)
	raw, err := c.richOperation(context.Background(), "contacts_preview", protocol.SendArgs{JIDs: []string{"5215512345678@s.whatsapp.net"}})
	if err != nil {
		t.Fatalf("vista previa sin cuenta: %v", err)
	}
	contacts, ok := raw.(map[string]any)["contacts"].([]contactPreview)
	if !ok || len(contacts) != 1 {
		t.Fatalf("contactos: %#v", raw)
	}
	if contacts[0].Phone == nil || *contacts[0].Phone != "+5215512345678" {
		t.Fatalf("teléfono sin cuenta: %+v", contacts[0])
	}
	if contacts[0].Name == "" {
		t.Fatalf("nombre vacío sin cuenta: %+v", contacts[0])
	}
	if _, err := c.richOperation(context.Background(), "send_contacts", protocol.SendArgs{
		ChatJID: "222@s.whatsapp.net", ClientID: strPtr("a4d278af-4338-4c13-9861-8902f7d0f40e"),
		JIDs: []string{"5215512345678@s.whatsapp.net"},
	}); !errors.Is(err, ErrOffline) {
		t.Fatalf("enviar contactos sin cuenta: %v (quería ErrOffline)", err)
	}
}
