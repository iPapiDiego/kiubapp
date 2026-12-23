package protocol

import "testing"

func TestFreeMemoryTakesNoArguments(t *testing.T) {
	if _, err := Parse([]byte(`{"v":1,"id":"1","cmd":"free_memory","args":{}}`)); err != nil {
		t.Fatalf("free_memory rechazado: %v", err)
	}
	if _, err := Parse([]byte(`{"v":1,"id":"1","cmd":"free_memory","args":{"x":1}}`)); err == nil {
		t.Fatal("free_memory aceptó argumentos")
	}
}
