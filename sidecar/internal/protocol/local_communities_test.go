package protocol

import "testing"

func TestLocalCommunitiesArgument(t *testing.T) {
	if _, err := Parse([]byte(`{"v":1,"id":"1","cmd":"communities_list","args":{"local_only":true}}`)); err != nil {
		t.Fatal(err)
	}
	for _, line := range []string{
		`{"v":1,"id":"1","cmd":"communities_list","args":{"local_only":null}}`,
		`{"v":1,"id":"1","cmd":"profile_get","args":{"local_only":true}}`,
	} {
		if _, err := Parse([]byte(line)); err == nil {
			t.Fatal("invalid local-only argument accepted")
		}
	}
}
