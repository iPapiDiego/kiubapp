package waclient

import (
	"os"
	"path/filepath"
	"testing"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

// Una foto grande en vuelo no puede volver a escribir la copia retirada.
func TestAvatarCacheSkipsLateWriteAfterInvalidation(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	raw := "12345678@s.whatsapp.net"
	dir := filepath.Join(c.dataDir, "avatars")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "full.png")
	token, session := c.beginAvatarDownload(raw, false)
	c.invalidatePictureEvent(&events.Picture{JID: types.NewJID("12345678", types.DefaultUserServer)})
	written, err := c.writeAvatarCache(raw, false, token, session, path, []byte("obsoleta"))
	if err != nil || written {
		t.Fatalf("escritura tras invalidar: written=%v err=%v", written, err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("la foto retirada reapareció tras la invalidación")
	}
	// Una descarga nueva posterior a la invalidación sí puede escribir.
	token, session = c.beginAvatarDownload(raw, false)
	written, err = c.writeAvatarCache(raw, false, token, session, path, []byte("nueva"))
	if err != nil || !written {
		t.Fatalf("escritura nueva rechazada: written=%v err=%v", written, err)
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != "nueva" {
		t.Fatalf("contenido = %q, %v", data, err)
	}
}

func TestAvatarCacheSkipsLateWriteAfterSessionInvalidation(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	raw := "87654321@s.whatsapp.net"
	dir := filepath.Join(c.dataDir, "avatars")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "full.png")
	token, session := c.beginAvatarDownload(raw, false)
	c.invalidateAvatarSession()
	written, err := c.writeAvatarCache(raw, false, token, session, path, []byte("obsoleta"))
	if err != nil || written {
		t.Fatalf("escritura tras cerrar sesión: written=%v err=%v", written, err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("la foto reapareció tras cerrar sesión")
	}
	// Otra descarga en vuelo distinta tampoco puede escribir tras el cierre.
	token, session = c.beginAvatarDownload(raw, false)
	c.invalidateAvatarSession()
	if written, err = c.writeAvatarCache(raw, false, token, session, path, []byte("otra")); err != nil || written {
		t.Fatalf("escritura tardía tras cierre: %v %v", written, err)
	}
}

func TestInvalidationOnlyAffectsThatJID(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	dir := filepath.Join(c.dataDir, "avatars")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	a, b := "111@s.whatsapp.net", "222@s.whatsapp.net"
	ta, sa := c.beginAvatarDownload(a, false)
	tb, sb := c.beginAvatarDownload(b, false)
	c.invalidateAvatarDownloads(a)
	pathB := filepath.Join(dir, "b.png")
	if written, err := c.writeAvatarCache(b, false, tb, sb, pathB, []byte("b")); err != nil || !written {
		t.Fatalf("otro JID se invalidó: %v %v", written, err)
	}
	if written, err := c.writeAvatarCache(a, false, ta, sa, filepath.Join(dir, "a.png"), []byte("a")); err != nil || written {
		t.Fatalf("JID invalidado escribió: %v %v", written, err)
	}
}

func TestPurgeInvalidatesInFlightAvatarWrites(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	raw := "333@s.whatsapp.net"
	dir := filepath.Join(c.dataDir, "avatars")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "full.png")
	token, session := c.beginAvatarDownload(raw, false)
	if err := c.purgeOnce(true); err != nil {
		t.Fatal(err)
	}
	written, err := c.writeAvatarCache(raw, false, token, session, path, []byte("obsoleta"))
	if err != nil || written {
		t.Fatalf("escritura tras purgar: written=%v err=%v", written, err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("la foto reapareció tras borrar la cuenta")
	}
}
