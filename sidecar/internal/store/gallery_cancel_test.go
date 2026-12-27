package store

import (
	"context"
	"testing"
	"time"
)

func TestGalleryIndexCancelledOnCloseAndClear(t *testing.T) {
	for _, action := range []string{"close", "clear"} {
		t.Run(action, func(t *testing.T) {
			s, err := Open(t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			// An index operation holds the same read lock until cancellation.
			ctx, cancel := context.WithCancel(context.Background())
			s.indexCancel = cancel
			started, finished := make(chan struct{}), make(chan struct{})
			go func() { s.readMu.RLock(); close(started); <-ctx.Done(); s.readMu.RUnlock(); close(finished) }()
			<-started
			done := make(chan error, 1)
			go func() {
				if action == "close" {
					done <- s.Close()
				} else {
					done <- s.ClearContext(context.Background())
				}
			}()
			select {
			case err := <-done:
				if err != nil {
					t.Fatal(err)
				}
			case <-time.After(time.Second):
				cancel()
				<-done
				t.Fatal("index was not cancelled")
			}
			<-finished
			if action == "clear" {
				_ = s.Close()
			}
		})
	}
}
