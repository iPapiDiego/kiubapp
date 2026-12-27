package protocol

import "github.com/google/uuid"

func validPreviewRequestID(value string) bool {
	id, err := uuid.Parse(value)
	return err == nil && id.String() == value
}
