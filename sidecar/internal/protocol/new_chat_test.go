package protocol

import "testing"

func TestNewChatCommandValidation(t *testing.T) {
	for _, line := range []string{
		`{"v":1,"id":"1","cmd":"new_chat","args":{"action":"contacts"}}`,
		`{"v":1,"id":"1","cmd":"new_chat","args":{"action":"lookup","input":"+51 999 111 222"}}`,
	} {
		if _, err := Parse([]byte(line)); err != nil {
			t.Fatal(err)
		}
	}
	for _, line := range []string{
		`{"v":1,"id":"1","cmd":"new_chat","args":{"action":"contacts","input":"123"}}`,
		`{"v":1,"id":"1","cmd":"new_chat","args":{"action":"lookup","input":"123","other":true}}`,
		`{"v":1,"id":"1","cmd":"new_chat","args":{"action":"lookup","input":""}}`,
	} {
		if _, err := Parse([]byte(line)); err == nil {
			t.Fatal("accepted invalid request")
		}
	}
}
