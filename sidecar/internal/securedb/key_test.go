package securedb_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"strings"
	"testing"
	"testing/iotest"

	"whatsapp-app/sidecar/internal/securedb"
)

func TestReadKeyExactamente32Bytes(t *testing.T) {
	want := testKey()
	readers := map[string]io.Reader{
		"de golpe":       bytes.NewReader(want[:]),
		"de uno en uno":  iotest.OneByteReader(bytes.NewReader(want[:])),
		"datos con EOF":  iotest.DataErrReader(bytes.NewReader(want[:])),
		"en dos mitades": io.MultiReader(bytes.NewReader(want[:16]), bytes.NewReader(want[16:])),
	}
	for name, r := range readers {
		got, err := securedb.ReadKey(r)
		if err != nil || got != want {
			t.Errorf("%s: clave distinta o error %v", name, err)
		}
	}
}

func TestReadKeyRechazaCortaLargaYVacia(t *testing.T) {
	k := testKey()
	long := append(append([]byte{}, k[:]...), 0)
	broken := errors.New("tubería rota")
	readers := map[string]io.Reader{
		"vacía":           bytes.NewReader(nil),
		"corta":           bytes.NewReader(k[:31]),
		"larga":           bytes.NewReader(long),
		"doble":           bytes.NewReader(bytes.Repeat(k[:], 2)),
		"error al inicio": iotest.ErrReader(broken),
		"error sin fin":   io.MultiReader(bytes.NewReader(k[:]), iotest.ErrReader(broken)),
	}
	for name, r := range readers {
		got, err := securedb.ReadKey(r)
		if err == nil {
			t.Errorf("%s: se aceptó", name)
			continue
		}
		if got != (securedb.Key{}) {
			t.Errorf("%s: devolvió bytes de clave junto al error", name)
		}
		assertNoKeyIn(t, err.Error(), k)
	}
}

func TestDeriveEstableYDistintaPorProposito(t *testing.T) {
	master := testKey()
	a := master.Derive("chats")
	if a != master.Derive("chats") {
		t.Fatal("Derive no es estable")
	}
	seen := map[securedb.Key]string{master: "maestra", {}: "cero"}
	for _, purpose := range []string{"chats", "session", "attachments", "chats2", ""} {
		k := master.Derive(purpose)
		if prev, ok := seen[k]; ok {
			t.Errorf("Derive(%q) coincide con %s", purpose, prev)
		}
		seen[k] = purpose
	}
	if otherKey().Derive("chats") == a {
		t.Error("dos claves maestras derivan lo mismo")
	}
	if master != testKey() {
		t.Error("Derive modificó la clave maestra")
	}
}

// assertNoKeyIn busca la clave en las formas en que suele escaparse.
func assertNoKeyIn(t testing.TB, text string, k securedb.Key) {
	t.Helper()
	raw := [32]byte(k)
	lower := strings.ToLower(text)
	for name, needle := range map[string]string{
		"hex":     hex.EncodeToString(raw[:8]),
		"base64":  base64.StdEncoding.EncodeToString(raw[:])[:16],
		"decimal": strings.Trim(fmt.Sprint(raw[:6]), "[]"),
		"go":      strings.Trim(strings.TrimPrefix(fmt.Sprintf("%#v", raw[:4]), "[]byte"), "{}"),
		"bytes":   string(raw[:8]),
	} {
		if strings.Contains(lower, strings.ToLower(needle)) {
			t.Errorf("la clave aparece en formato %s", name)
		}
	}
}

func TestKeyNuncaSeImprime(t *testing.T) {
	k := testKey()
	if k.String() != "[clave]" || k.GoString() != "[clave]" {
		t.Error(`String y GoString deben devolver "[clave]"`)
	}
	for _, verb := range []string{"%v", "%+v", "%#v", "%s"} {
		for name, value := range map[string]any{"valor": k, "puntero": &k} {
			if got := fmt.Sprintf(verb, value); got != "[clave]" {
				t.Errorf("%s de %s no devuelve [clave]", verb, name)
			}
		}
		nested := fmt.Sprintf(verb, struct{ K securedb.Key }{k})
		list := fmt.Sprintf(verb, []securedb.Key{k})
		assertNoKeyIn(t, nested+list+fmt.Sprintf(verb, k.Derive("chats")), k)
	}
	assertNoKeyIn(t, fmt.Sprint(k)+fmt.Errorf("clave %v", k).Error(), k)
}

func TestErroresSinClaveNiRutas(t *testing.T) {
	base := newClosed(t, 3)
	_, err := securedb.Migrate(context.Background(), base.path, testKey(), securedb.Hooks{})
	must(t, err)
	wrong := otherKey()
	_, openErr := securedb.Open(base.path, wrong, securedb.Options{})
	_, migrateErr := securedb.Migrate(context.Background(), base.path, wrong, securedb.Hooks{})
	for name, err := range map[string]error{"Open": openErr, "Migrate": migrateErr} {
		if !errors.Is(err, securedb.ErrKey) {
			t.Errorf("%s: se esperaba ErrKey, llegó %v", name, err)
			continue
		}
		text := fmt.Sprintf("%v %+v %#v", err, err, err)
		assertNoKeyIn(t, text, wrong)
		assertNoKeyIn(t, text, testKey())
		if strings.Contains(err.Error(), "Datos de José") || strings.Contains(err.Error(), "hexkey") {
			t.Errorf("%s: el error revela la ruta o la URI", name)
		}
	}
}
