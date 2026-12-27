package store

import (
	"testing"
	"whatsapp-app/sidecar/internal/securedb"
)

// TestKey returns a fixed synthetic master key only in a Go test process.
func TestKey() securedb.Key {
	if !testing.Testing() {
		return securedb.Key{}
	}
	return securedb.Key{0x6b, 0x69, 0x75, 0x62, 0x61, 0x70, 0x70, 0x2d, 0x74, 0x65, 0x73, 0x74, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20}
}
