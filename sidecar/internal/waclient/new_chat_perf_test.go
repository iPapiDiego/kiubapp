package waclient

import (
	"fmt"
	"go.mau.fi/whatsmeow/types"
	"testing"
)

func BenchmarkNewChat5000Contacts(b *testing.B) {
	source := make(map[types.JID]types.ContactInfo, 5000)
	for i := 0; i < 5000; i++ {
		jid := types.NewJID(fmt.Sprintf("519%08d", i), types.DefaultUserServer)
		source[jid] = types.ContactInfo{FullName: fmt.Sprintf("Persona %04d", i)}
	}
	own := types.NewJID("51999999999", types.DefaultUserServer)
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if len(buildNewChatContacts(source, nil, nil, own)) != 5001 {
			b.Fatal("unexpected contact count")
		}
	}
}
