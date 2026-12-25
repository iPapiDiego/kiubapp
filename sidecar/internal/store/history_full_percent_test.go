package store

import (
	"testing"
	"time"
)

// Las versiones anteriores guardaban en history_percent el 99 % de las fases
// previas; reutilizarlo dejaría el aviso clavado al reiniciar a mitad.
func TestHistoryPercentIgnoresOldEarlyPhaseValue(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err = s.setMeta("history_percent", 99); err != nil {
		t.Fatal(err)
	}
	if got := s.HistoryMeta().Percent; got != 0 {
		t.Fatalf("percent = %d", got)
	}
	if err = s.MarkHistoryBlock(time.Unix(10, 0), 25); err != nil {
		t.Fatal(err)
	}
	if got := s.HistoryMeta().Percent; got != 25 {
		t.Fatalf("percent = %d", got)
	}
}
