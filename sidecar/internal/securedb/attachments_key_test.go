package securedb

import (
	"crypto/hkdf"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"testing"

	"golang.org/x/crypto/chacha20poly1305"
)

// Los mismos valores están fijados en src-tauri/src/services/attachment_crypto_tests.rs.
const (
	attachmentsKeyHex = "91fa2c5d712470a6988367252e58385bb057327bf07bb498b61f387813bb1021"
	attachmentsVector = "4b41545401a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5c878570fe35a21680bea94e8a43abd80f626139df240dc133d72eaa725eb"
)

func syntheticMaster() (k Key) {
	for i := range k {
		k[i] = byte(i + 1)
	}
	return k
}

func TestClaveDeAdjuntosValorConocido(t *testing.T) {
	got := syntheticMaster().Derive("attachments")
	if h := hex.EncodeToString(got[:]); h != attachmentsKeyHex {
		t.Fatalf("clave derivada: %s", h)
	}
}

// Fija el formato de adjuntos de la 1.6.0 con una implementación ajena a Rust.
func TestFormatoDeAdjuntosValorConocido(t *testing.T) {
	master := syntheticMaster().Derive("attachments")
	salt := make([]byte, 32)
	for i := range salt {
		salt[i] = 0xa5
	}
	key, err := hkdf.Key(sha256.New, master[:], salt, "kiubapp/1/attachments/file", 32)
	if err != nil {
		t.Fatal(err)
	}
	aead, err := chacha20poly1305.New(key)
	if err != nil {
		t.Fatal(err)
	}
	aad := append([]byte("KATT\x01"), "a4d278af-4338-4c13-9861-8902f7d0f40e"...)
	aad = append(aad, 'd')
	aad = binary.BigEndian.AppendUint64(aad, 0)
	aad = append(aad, 1)
	out := append([]byte("KATT\x01"), salt...)
	out = aead.Seal(out, make([]byte, 12), []byte("%PDF-synthetic"), aad)
	if h := hex.EncodeToString(out); h != attachmentsVector {
		t.Fatalf("vector: %s", h)
	}
}
