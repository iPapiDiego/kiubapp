package waclient

import "testing"

// Sin reloj, el motor avisaría de ofertas viejas al reconectar.
func TestOpenGivesTheSyncEngineAClock(t *testing.T) {
	c, err := Open(t.TempDir(), func(string, any) {})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if c.syncer.Now == nil {
		t.Fatal("missing clock")
	}
}
