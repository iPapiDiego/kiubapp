package securedb

import (
	"sync"
	"syscall"
)

var umaskMu sync.Mutex

// PrivateUmask restricts new files to their owner. It is safe to call again
// when a caller relaxed the mask, for example a test that checks permissions.
func PrivateUmask() {
	umaskMu.Lock()
	defer umaskMu.Unlock()
	syscall.Umask(0o077)
}
