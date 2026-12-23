package waclient

import (
	"testing"
	"time"
)

func TestLogoutRemovesUnownedSessionTables(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	for _, query := range []string{
		`INSERT INTO whatsmeow_lid_map(lid,pn) VALUES('test-lid','test-pn')`,
		`INSERT INTO whatsmeow_privacy_tokens(our_jid,their_jid,token,timestamp) VALUES('a','b',x'01',1)`,
	} {
		if _, err := c.db.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	if err := c.logout(time.Second); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"whatsmeow_lid_map", "whatsmeow_privacy_tokens"} {
		var count int
		if err := c.db.QueryRow("SELECT COUNT(*) FROM " + table).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != 0 {
			t.Errorf("%s retains %d rows", table, count)
		}
	}
}
