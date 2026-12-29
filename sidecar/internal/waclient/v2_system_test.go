package waclient

import (
	"testing"

	"whatsapp-app/sidecar/internal/store"
)

func TestV2C9NoSePuedeReenviar(t *testing.T) {
	text := "Ana añadió a Luis"
	for _, kind := range []string{"system", "waiting"} {
		if forwardable(store.Message{ID: "sys-1", Kind: kind, Text: &text}) {
			t.Fatalf("%s no debe poder reenviarse", kind)
		}
	}
}

func TestV2C9NoSePuedeCitar(t *testing.T) {
	c := forwardClient(t)
	text := "Ana añadió a Luis"
	seed(t, c, store.Message{ID: "sys-1", Kind: "system", Text: &text}, nil)
	if ctx, quoted := c.loadQuotedContext(sourceChat, "sys-1"); ctx != nil || quoted != nil {
		t.Fatalf("se citó un aviso: %+v", quoted)
	}
}
