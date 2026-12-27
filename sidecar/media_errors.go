package main

import (
	"errors"

	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/waclient"
)

// mediaProblem traduce los fallos estables de adjuntos a códigos del protocolo v1.
func mediaProblem(err error) *protocol.Error {
	switch {
	case errors.Is(err, waclient.ErrOffline):
		return &protocol.Error{Code: "media_offline", Message: "Not connected"}
	case errors.Is(err, media.ErrTooLarge):
		return &protocol.Error{Code: "media_too_large", Message: "File too large"}
	case errors.Is(err, media.ErrUnsupportedFormat):
		return &protocol.Error{Code: "media_unsupported_format", Message: "Unsupported format"}
	case errors.Is(err, waclient.ErrInvalidArgs):
		return &protocol.Error{Code: "invalid_args", Message: "Invalid command arguments"}
	default:
		return &protocol.Error{Code: "operation_failed", Message: "Operation unavailable"}
	}
}
