package waclient

import (
	"bytes"
	"os"
	"testing"
)

func TestClearSessionDataOverwritesKeys(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	var seq int
	var name, path string
	if err := c.db.QueryRow("PRAGMA database_list").Scan(&seq, &name, &path); err != nil {
		t.Fatal(err)
	}
	// Restos como los que dejó una versión sin secure_delete.
	for _, query := range []string{
		"PRAGMA secure_delete=0",
		// Muchas filas: al borrarlas quedan páginas libres con su contenido.
		`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<2000)
		 INSERT INTO whatsmeow_lid_map(lid,pn) SELECT 'CLAVE-MARCADOR'||i, i FROM n`,
		"DELETE FROM whatsmeow_lid_map",
		"PRAGMA secure_delete=1",
	} {
		if _, err := c.db.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	if err := c.clearSessionData(); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(b, []byte("CLAVE-MARCADOR")) {
		t.Fatal("session.db keeps deleted data")
	}
}
