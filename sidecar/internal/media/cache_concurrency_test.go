package media

import (
	"sync/atomic"
	"testing"
	"time"
)

func TestClearDoesNotWaitForDownloadOrPublishAfterwards(t *testing.T) {
	c := &Cache{dir: t.TempDir() + "/media", limit: 1024}
	started, release := make(chan struct{}), make(chan struct{})
	done := make(chan error, 1)
	go func() {
		_, _, err := c.Download("chat", "id", "image/png", 4, func(f *LimitedFile) error { close(started); <-release; _, e := f.Write([]byte("data")); return e }, nil)
		done <- err
	}()
	<-started
	cleared := make(chan error, 1)
	go func() { cleared <- c.Clear() }()
	select {
	case err := <-cleared:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(250 * time.Millisecond):
		close(release)
		<-done
		t.Fatal("clear waited for network")
	}
	close(release)
	<-done
	if _, ok := c.Get("chat", "id", "image/png"); ok {
		t.Fatal("download repopulated cleared cache")
	}
}

func TestConcurrentDownloadsShareWork(t *testing.T) {
	c := &Cache{dir: t.TempDir() + "/media", limit: 1024}
	started, release := make(chan struct{}), make(chan struct{})
	var calls atomic.Int32
	run := func(f *LimitedFile) error {
		if calls.Add(1) == 1 {
			close(started)
			<-release
		}
		_, err := f.Write([]byte("data"))
		return err
	}
	done := make(chan error, 2)
	go func() { _, _, e := c.Download("chat", "id", "image/png", 4, run, nil); done <- e }()
	<-started
	go func() { _, _, e := c.Download("chat", "id", "image/png", 4, run, nil); done <- e }()
	time.Sleep(50 * time.Millisecond)
	close(release)
	for i := 0; i < 2; i++ {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	if calls.Load() != 1 {
		t.Fatalf("download executed %d times", calls.Load())
	}
}
