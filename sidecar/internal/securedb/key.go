// Package securedb provides encrypted SQLite storage and recoverable migration.
package securedb

import (
	"crypto/hkdf"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
)

var (
	ErrKey      = errors.New("clave ausente o base inaccesible")
	ErrNoSpace  = errors.New("espacio insuficiente")
	ErrCorrupt  = errors.New("base de datos dañada")
	ErrBusy     = errors.New("base de datos ocupada")
	ErrConflict = errors.New("conflicto entre originales")
)

// Key holds 256 bits of key material and redacts formatted output.
type Key [32]byte

func (Key) String() string               { return "[clave]" }
func (Key) GoString() string             { return "[clave]" }
func (Key) Format(s fmt.State, _ rune)   { _, _ = io.WriteString(s, "[clave]") }
func (Key) MarshalJSON() ([]byte, error) { return []byte(`"[clave]"`), nil }

// ReadKey reads exactly 32 bytes and requires the reader to reach EOF.
func ReadKey(r io.Reader) (Key, error) {
	var k Key
	var b [33]byte
	defer clear(b[:])
	n, err := io.ReadFull(r, b[:])
	if n != 32 || !errors.Is(err, io.ErrUnexpectedEOF) {
		return Key{}, ErrKey
	}
	copy(k[:], b[:32])
	if k == (Key{}) {
		return Key{}, ErrKey
	}
	return k, nil
}

// Derive derives a stable, purpose-separated key using HKDF-SHA256.
func (k Key) Derive(purpose string) Key {
	defer clear(k[:])
	var out Key
	if k == (Key{}) {
		return out
	}
	b, err := hkdf.Key(sha256.New, k[:], nil, "kiubapp/1/"+purpose, 32)
	if err == nil {
		copy(out[:], b)
		clear(b)
	}
	return out
}
