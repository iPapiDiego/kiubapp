package waclient

import (
	"context"
	"testing"
)

func TestLinkPreviewCancellationBeforeAndAfterStart(t *testing.T) {
	var requests previewRequests
	requests.stop("before")
	before, finish := requests.begin(context.Background(), "before")
	if before.Err() == nil {
		t.Fatal("se inició una petición ya cancelada")
	}
	finish()
	active, finish := requests.begin(context.Background(), "active")
	if active.Err() != nil {
		t.Fatal("petición nueva cancelada")
	}
	requests.stop("active")
	if active.Err() == nil {
		t.Fatal("la petición activa sigue viva")
	}
	finish()
	fresh, finish := requests.begin(context.Background(), "fresh")
	if fresh.Err() != nil {
		t.Fatal("se canceló otra petición")
	}
	finish()
}
