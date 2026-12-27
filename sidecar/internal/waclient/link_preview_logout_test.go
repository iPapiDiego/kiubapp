package waclient

import (
	"reflect"
	"testing"

	"go.mau.fi/whatsmeow/types/events"
)

func previewSurvives(t *testing.T, c *Client, token string) bool {
	t.Helper()
	get := linkCache(t, c).MethodByName("Get")
	return get.Call([]reflect.Value{reflect.ValueOf(token), reflect.ValueOf(linkURL)})[1].Bool()
}

func TestRemoteRevocationClearsTheLinkPreviewCache(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	token := putPreview(t, c, linkURL, nil)
	if !previewSurvives(t, c, token) {
		t.Fatal("la vista no se guardó")
	}
	c.onEvent(&events.LoggedOut{OnConnect: true, Reason: events.ConnectFailureLoggedOut})
	waitFor(t, func() bool {
		c.mu.Lock()
		defer c.mu.Unlock()
		return !c.loggingOut && c.state == "logged_out"
	})
	if previewSurvives(t, c, token) {
		t.Fatal("la revocación remota dejó la vista previa en memoria")
	}
}

// Pair desde logged_out limpia con beginLogout(true) antes de emparejar. Se
// llama a esa limpieza directamente: Pair abriría después una conexión real.
func TestPairingFromLoggedOutClearsTheLinkPreviewCache(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	c.setState("logged_out")
	token := putPreview(t, c, linkURL, nil)
	done := make(chan error, 1)
	if err := c.beginLogout(true, func(err error) { done <- err }); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if previewSurvives(t, c, token) {
		t.Fatal("emparejar desde logged_out conservó la vista previa")
	}
}
