package protocol

import (
	"encoding/json"
	"testing"
)

func TestStorageUsageCommandArguments(t *testing.T) {
	valid, _ := json.Marshal(map[string]any{"v": 1, "id": "1", "cmd": "storage_usage", "args": map[string]any{}})
	if _, err := Parse(valid); err != nil {
		t.Fatalf("storage_usage rejected: %v", err)
	}
	extra, _ := json.Marshal(map[string]any{"v": 1, "id": "1", "cmd": "storage_usage", "args": map[string]any{"path": "/tmp"}})
	if _, err := Parse(extra); err == nil {
		t.Fatal("storage_usage accepted arguments")
	}
}
