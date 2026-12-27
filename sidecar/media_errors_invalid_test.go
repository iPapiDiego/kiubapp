package main

import (
	"testing"

	"whatsapp-app/sidecar/internal/waclient"
)

func TestMediaProblemInvalidArgs(t *testing.T) {
	problem := mediaProblem(waclient.ErrInvalidArgs)
	if problem.Code != "invalid_args" || problem.Message == "" {
		t.Fatalf("código inesperado: %+v", problem)
	}
}
