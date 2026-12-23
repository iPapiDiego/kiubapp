package protocol

import "testing"

func TestReadReceiptsOptionIsOptional(t *testing.T) {
	const jid = "34600000001@s.whatsapp.net"
	line := func(cmd, args string) []byte {
		return []byte(`{"v":1,"id":"1","cmd":"` + cmd + `","args":{` + args + `}}`)
	}
	chat := `"chat_jid":"` + jid + `"`
	action := func(name string) string { return chat + `,"action":"` + name + `","duration_s":null` }
	status := `"jid":"` + jid + `","id":"A"`
	for _, ok := range [][]byte{
		line("mark_read", chat), line("mark_read", chat+`,"read_receipts":false`),
		line("chat_action", action("mark_read")+`,"read_receipts":false`),
		line("status_seen", status), line("status_seen", status+`,"read_receipts":false`),
	} {
		if _, problem := Parse(ok); problem != nil {
			t.Fatalf("rejected %s: %v", ok, problem)
		}
	}
	for _, bad := range [][]byte{
		line("mark_read", chat+`,"read_receipts":null`), line("mark_read", chat+`,"read_receipts":"no"`),
		line("messages_older", chat+`,"read_receipts":false`),
		line("chat_action", action("pin")+`,"read_receipts":false`),
	} {
		if _, problem := Parse(bad); problem == nil {
			t.Fatalf("accepted %s", bad)
		}
	}
	c, _ := Parse(line("mark_read", chat+`,"read_receipts":false`))
	if c.Conversation.ReadReceipts == nil || *c.Conversation.ReadReceipts {
		t.Fatal("option lost")
	}
}
