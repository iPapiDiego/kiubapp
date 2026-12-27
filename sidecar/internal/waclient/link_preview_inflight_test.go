package waclient

import (
	"context"
	"reflect"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/linkpreview"
)

func TestLinkPreviewInFlightCannotRepopulateClearedCache(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	started, release := make(chan struct{}), make(chan struct{})
	c.fetchLinkPreview = func(_ context.Context, raw string) (*linkpreview.Preview, error) {
		close(started)
		<-release
		return &linkpreview.Preview{URL: raw, Domain: "example.com", Title: "Prueba"}, nil
	}
	type outcome struct {
		value any
		err   error
	}
	done := make(chan outcome, 1)
	c.BeginLinkPreview("https://example.com/", "", func(value any, err error) { done <- outcome{value, err} })
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("la consulta no comenzó")
	}
	c.linkPreviews.Clear()
	close(release)
	select {
	case got := <-done:
		if got.err == nil || got.value != nil {
			t.Fatal("una consulta anterior al borrado publicó una vista")
		}
		if count := reflect.ValueOf(c.linkPreviews).Elem().FieldByName("entries").Len(); count != 0 {
			t.Fatalf("la consulta anterior conservó %d entradas", count)
		}
	case <-time.After(time.Second):
		t.Fatal("la consulta no terminó")
	}
}
