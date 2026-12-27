package protocol

import "testing"

func TestPrivacyStateValidation(t *testing.T) {
	valid := `{"v":1,"id":"1","cmd":"privacy_state","args":{}}`
	if _, err := Parse([]byte(valid)); err != nil {
		t.Fatal(err)
	}
	for _, line := range []string{
		`{"v":1,"id":"1","cmd":"privacy_state","args":{"locked":true}}`,
		`{"v":1,"id":"1","cmd":"privacy_state","args":null}`,
		`{"v":1,"id":"1","cmd":"privacy_state","args":{"extra":1}}`,
	} {
		if _, err := Parse([]byte(line)); err == nil {
			t.Fatal("invalid privacy clear accepted")
		}
	}
}
