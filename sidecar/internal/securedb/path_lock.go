package securedb

import "sync"

type pathLock struct {
	mu    sync.Mutex
	users int
}

var pathLocks = struct {
	sync.Mutex
	entries map[string]*pathLock
}{entries: make(map[string]*pathLock)}

// lockPath serializes connection initialization for the same absolute path.
func lockPath(path string) func() {
	pathLocks.Lock()
	l := pathLocks.entries[path]
	if l == nil {
		l = &pathLock{}
		pathLocks.entries[path] = l
	}
	l.users++
	pathLocks.Unlock()
	l.mu.Lock()
	return func() {
		l.mu.Unlock()
		pathLocks.Lock()
		l.users--
		if l.users == 0 {
			delete(pathLocks.entries, path)
		}
		pathLocks.Unlock()
	}
}
