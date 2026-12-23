package main

import (
	"errors"
	"testing"

	"whatsapp-app/sidecar/internal/waclient"
)

func TestLogoutReply(t *testing.T) {
	for _, tc := range []struct {
		err    error
		remote bool
	}{{nil, true}, {waclient.ErrLogoutTimeout, false}, {waclient.ErrRemoteLogout, false}} {
		data, problem := logoutReply(tc.err)
		if problem != nil || data["remote"] != tc.remote {
			t.Fatalf("respuesta inesperada para %v", tc.err)
		}
	}
	for err, code := range map[error]string{waclient.ErrLocalDelete: "local_delete_failed", errors.New("x"): "logout_failed"} {
		if _, problem := logoutReply(err); problem == nil || problem.Code != code {
			t.Fatalf("código inesperado para %v", err)
		}
	}
}
