package main

import (
	"errors"
	"testing"

	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/waclient"
)

func TestMediaProblemStableCodes(t *testing.T) {
	cases := []struct {
		err  error
		code string
	}{
		{waclient.ErrOffline, "media_offline"},
		{media.ErrTooLarge, "media_too_large"},
		{media.ErrUnsupportedFormat, "media_unsupported_format"},
		{errors.New("otro"), "operation_failed"},
	}
	for _, tc := range cases {
		problem := mediaProblem(tc.err)
		if problem.Code != tc.code {
			t.Fatalf("mediaProblem(%v).Code = %q, want %q", tc.err, problem.Code, tc.code)
		}
		if problem.Message == "" {
			t.Fatalf("mediaProblem(%v) sin mensaje", tc.err)
		}
	}
}
