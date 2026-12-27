package waclient

import (
	"context"
	"errors"
	"net/netip"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/linkpreview"
)

func TestLinkPreviewLimitsConcurrentFetchesAndCancelsWaiters(t *testing.T) {
	var active, maxActive atomic.Int32
	entered := make(chan struct{}, 3)
	release := make(chan struct{}, 3)
	resolve := func(ctx context.Context, _ string) ([]netip.Addr, error) {
		n := active.Add(1)
		defer active.Add(-1)
		for old := maxActive.Load(); n > old && !maxActive.CompareAndSwap(old, n); old = maxActive.Load() {
		}
		entered <- struct{}{}
		select {
		case <-release:
			return nil, errors.New("fin")
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	f := linkpreview.New(linkpreview.Options{Resolve: resolve, Timeout: time.Second * 5})
	var wg sync.WaitGroup
	launch := func(ctx context.Context) {
		wg.Add(1)
		go func() { defer wg.Done(); _, _ = f.Fetch(ctx, "https://example.com/") }()
	}
	launch(context.Background())
	launch(context.Background())
	for i := 0; i < 2; i++ {
		select {
		case <-entered:
		case <-time.After(time.Second):
			t.Fatal("no iniciaron dos consultas")
		}
	}
	waitCtx, cancel := context.WithCancel(context.Background())
	launch(waitCtx)
	select {
	case <-entered:
		t.Fatal("se inició una tercera consulta")
	case <-time.After(100 * time.Millisecond):
	}
	cancel()
	release <- struct{}{}
	release <- struct{}{}
	wg.Wait()
	if maxActive.Load() > 2 {
		t.Fatalf("consultas activas: %d", maxActive.Load())
	}
	select {
	case <-entered:
		t.Fatal("la consulta cancelada llegó al resolver")
	default:
	}
}
