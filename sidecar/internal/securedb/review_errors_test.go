package securedb

import (
	"context"
	"errors"
	"testing"

	"github.com/ncruces/go-sqlite3"
)

func TestRevisionClasificaErroresSinConfundirClave(t *testing.T) {
	for _, tc := range []struct {
		err, want error
		encrypted bool
	}{
		{sqlite3.BUSY, ErrBusy, true}, {sqlite3.BUSY_SNAPSHOT, ErrBusy, true}, {sqlite3.LOCKED, ErrBusy, false},
		{sqlite3.NOTADB, ErrKey, true}, {sqlite3.NOTADB, ErrCorrupt, false}, {sqlite3.CORRUPT, ErrCorrupt, true},
		{context.Canceled, context.Canceled, true}, {context.DeadlineExceeded, context.DeadlineExceeded, true},
	} {
		if got := classifyError(context.Background(), tc.err, tc.encrypted); !errors.Is(got, tc.want) {
			t.Errorf("%v: %v", tc.err, got)
		}
	}
	for _, e := range []error{sqlite3.IOERR_READ, sqlite3.CANTOPEN} {
		got := classifyError(context.Background(), e, true)
		if got == nil || errors.Is(got, ErrKey) || errors.Is(got, ErrCorrupt) {
			t.Errorf("lectura clasificada mal: %v", got)
		}
	}
}
