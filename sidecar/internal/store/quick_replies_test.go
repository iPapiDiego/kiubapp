package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"whatsapp-app/sidecar/internal/securedb"
)

func TestQuickRepliesCRUDAndLimits(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	items, err := s.ListQuickReplies()
	if err != nil || items == nil || len(items) != 0 {
		t.Fatalf("lista inicial = %#v, %v", items, err)
	}
	first, err := s.SaveQuickReply(QuickReplyInput{Shortcut: "precio", Text: "Precio: {precio}\nGracias"})
	if err != nil || !ValidQuickReplyID(first.ID) || first.Shortcut != "precio" {
		t.Fatalf("guardar = %#v, %v", first, err)
	}
	second, err := s.SaveQuickReply(QuickReplyInput{Shortcut: "catalogo", Text: "Te paso el catálogo"})
	if err != nil {
		t.Fatal(err)
	}
	third, err := s.SaveQuickReply(QuickReplyInput{Shortcut: "horario", Text: "Atendemos de lunes a viernes"})
	if err != nil {
		t.Fatal(err)
	}
	for _, duplicate := range []string{"precio", "PRECIO", "catalogo", "Catálogo"} {
		if _, err = s.SaveQuickReply(QuickReplyInput{Shortcut: duplicate, Text: "repetida"}); !errors.Is(err, ErrQuickReplyDuplicate) {
			t.Fatalf("%q repetido devolvió %v", duplicate, err)
		}
	}
	accented, err := s.SaveQuickReply(QuickReplyInput{Shortcut: "información", Text: "Datos"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.SaveQuickReply(QuickReplyInput{Shortcut: "INFORMACION", Text: "Otra"}); !errors.Is(err, ErrQuickReplyDuplicate) {
		t.Fatal("la tilde no se plegó al comparar el atajo")
	}
	updated, err := s.SaveQuickReply(QuickReplyInput{ID: first.ID, Shortcut: "precio", Text: "Precio actualizado"})
	if err != nil || updated.ID != first.ID || updated.Text != "Precio actualizado" {
		t.Fatal("no se actualizó la frase")
	}
	if _, err = s.SaveQuickReply(QuickReplyInput{ID: first.ID, Shortcut: "catalogo", Text: "Choque"}); !errors.Is(err, ErrQuickReplyDuplicate) {
		t.Fatal("la edición aceptó un atajo repetido")
	}
	if _, err = s.SaveQuickReply(QuickReplyInput{ID: strings.Repeat("a", 32), Shortcut: "nueva", Text: "x"}); !errors.Is(err, ErrQuickReplyInvalid) {
		t.Fatal("aceptó editar una frase inexistente")
	}
	for _, input := range []QuickReplyInput{
		{Shortcut: "", Text: "x"},
		{Shortcut: strings.Repeat("a", 33), Text: "x"},
		{Shortcut: "con espacio", Text: "x"},
		{Shortcut: "/precio", Text: "x"},
		{Shortcut: "precio.uno", Text: "x"},
		{Shortcut: "precio", Text: "   \n "},
		{Shortcut: "precio", Text: strings.Repeat("é", 4001)},
		{Shortcut: "precio", Text: "x", ID: "ABC"},
	} {
		if _, err = s.SaveQuickReply(input); !errors.Is(err, ErrQuickReplyInvalid) {
			t.Fatalf("entrada inválida aceptada: %#v (%v)", input, err)
		}
	}
	okText, err := s.SaveQuickReply(QuickReplyInput{Shortcut: "emoji", Text: strings.Repeat("😊", 4000)})
	if err != nil {
		t.Fatalf("4000 caracteres con emoji rechazados: %v", err)
	}
	_ = okText
	if err = s.OrderQuickReplies([]string{third.ID, first.ID, accented.ID, second.ID, okText.ID}); err != nil {
		t.Fatal(err)
	}
	items, err = s.ListQuickReplies()
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, item := range items {
		ids = append(ids, item.ID)
	}
	wantOrder := []string{third.ID, first.ID, accented.ID, second.ID, okText.ID}
	if !reflect.DeepEqual(ids, wantOrder) {
		t.Fatalf("orden = %v, quería %v", ids, wantOrder)
	}
	for _, invalid := range [][]string{
		{first.ID, first.ID},
		{first.ID},
		append(append([]string{}, wantOrder...), "x"),
		append(append([]string{}, wantOrder[:4]...), first.ID),
	} {
		if err = s.OrderQuickReplies(invalid); !errors.Is(err, ErrQuickReplyInvalid) {
			t.Fatalf("orden inválido aceptado: %v (%v)", invalid, err)
		}
	}
	if err = s.DeleteQuickReply(second.ID); err != nil {
		t.Fatal(err)
	}
	items, _ = s.ListQuickReplies()
	for _, item := range items {
		if item.ID == second.ID {
			t.Fatal("la frase borrada sigue en la lista")
		}
	}
	if err = s.DeleteQuickReply("invalido"); !errors.Is(err, ErrQuickReplyInvalid) {
		t.Fatal("borrado con id inválido aceptado")
	}
}

func TestQuickRepliesPersistAndReorder(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	a, err := s.SaveQuickReply(QuickReplyInput{Shortcut: "uno", Text: "Texto uno"})
	if err != nil {
		t.Fatal(err)
	}
	b, err := s.SaveQuickReply(QuickReplyInput{Shortcut: "dos", Text: "Línea 1\nLínea 2"})
	if err != nil {
		t.Fatal(err)
	}
	if err = s.OrderQuickReplies([]string{b.ID, a.ID}); err != nil {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	items, err := s.ListQuickReplies()
	if err != nil || len(items) != 2 || items[0].ID != b.ID || items[1].ID != a.ID || items[0].Text != "Línea 1\nLínea 2" {
		t.Fatalf("persistencia = %#v, %v", items, err)
	}
}

func TestQuickRepliesLimit(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for i := 0; i < MaxQuickReplies; i++ {
		if _, err = s.SaveQuickReply(QuickReplyInput{Shortcut: fmt.Sprintf("frase%d", i), Text: "texto"}); err != nil {
			t.Fatalf("frase %d: %v", i, err)
		}
	}
	items, err := s.ListQuickReplies()
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != MaxQuickReplies {
		t.Fatalf("guardadas = %d", len(items))
	}
	if _, err = s.SaveQuickReply(QuickReplyInput{Shortcut: "sobra", Text: "no cabe"}); !errors.Is(err, ErrQuickReplyLimit) {
		t.Fatalf("límite = %v", err)
	}
}

func TestQuickRepliesClearedWithAccount(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err = s.SaveQuickReply(QuickReplyInput{Shortcut: "secreto", Text: marker + strings.Repeat("x", 100)}); err != nil {
		t.Fatal(err)
	}
	if err = s.Clear(); err != nil {
		t.Fatal(err)
	}
	items, err := s.ListQuickReplies()
	if err != nil || len(items) != 0 {
		t.Fatalf("tras cerrar sesión quedan frases: %#v, %v", items, err)
	}
	assertNoMarker(t, dir)
}

func TestQuickRepliesMigrationOnEncryptedBaseWithoutTable(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.Update("1@s.whatsapp.net", func(c *Chat) { c.Name = "Ejemplo" }); err != nil {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	raw, err := securedb.Open(filepath.Join(dir, "chats.db"), TestKey().Derive("chats.db"), securedb.Options{WAL: true})
	if err != nil {
		t.Fatal(err)
	}
	var version int
	if err = raw.QueryRow(`PRAGMA user_version`).Scan(&version); err != nil {
		t.Fatal(err)
	}
	if _, err = raw.Exec(`DROP TABLE quick_replies`); err != nil {
		t.Fatal(err)
	}
	if err = raw.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = OpenWithKey(dir, TestKey())
	if err != nil {
		t.Fatalf("una base cifrada sin la tabla no abre: %v", err)
	}
	var after int
	if err = s.db.QueryRow(`PRAGMA user_version`).Scan(&after); err != nil || after != version {
		t.Fatalf("la migración cambió user_version: %d → %d (%v)", version, after, err)
	}
	chat, err := s.Get("1@s.whatsapp.net")
	if err != nil || chat.Name != "Ejemplo" {
		t.Fatalf("se perdió el chat existente: %#v, %v", chat, err)
	}
	if _, err = s.SaveQuickReply(QuickReplyInput{Shortcut: "precio", Text: "Hola"}); err != nil {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	// Volver a abrir sin borrar la tabla no cambia nada ni duplica datos.
	s, err = OpenWithKey(dir, TestKey())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	items, err := s.ListQuickReplies()
	if err != nil || len(items) != 1 || items[0].Shortcut != "precio" {
		t.Fatalf("reabrir = %#v, %v", items, err)
	}
}

func TestQuickRepliesEncodedJSONFitsListLimit(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	const limit = 700 * 1024
	worst := strings.Repeat("\x01😀", 2000)
	saved := 0
	for i := 0; i < MaxQuickReplies; i++ {
		_, err = s.SaveQuickReply(QuickReplyInput{
			Shortcut: fmt.Sprintf("llena%d", i),
			Text:     worst,
		})
		if err != nil {
			break
		}
		saved++
		items, listErr := s.ListQuickReplies()
		if listErr != nil {
			t.Fatal(listErr)
		}
		raw, marshalErr := json.Marshal(items)
		if marshalErr != nil {
			t.Fatal(marshalErr)
		}
		if len(raw) > limit {
			t.Fatalf("se guardaron %d frases: el JSON mide %d bytes y supera 700 KiB", saved, len(raw))
		}
	}
	if saved == 0 || saved >= MaxQuickReplies {
		t.Fatalf("frases guardadas antes del tope = %d; se esperaba que el tamaño frenara antes de 200", saved)
	}
	if err == nil || !errors.Is(err, ErrQuickReplyFull) || !strings.Contains(err.Error(), "No queda espacio para más frases") {
		t.Fatalf("error al superar el tamaño = %v", err)
	}
	items, listErr := s.ListQuickReplies()
	if listErr != nil || len(items) != saved {
		t.Fatalf("la lista tras el rechazo = %d, %v", len(items), listErr)
	}
	payload, marshalErr := json.Marshal(struct {
		Items []QuickReply `json:"items"`
	}{Items: items})
	if marshalErr != nil {
		t.Fatal(marshalErr)
	}
	if len(payload) > limit {
		t.Fatalf("la respuesta completa mide %d bytes", len(payload))
	}
}

func TestQuickRepliesEncodedJSONUpdateRollback(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	small, err := s.SaveQuickReply(QuickReplyInput{Shortcut: "corta", Text: "texto"})
	if err != nil {
		t.Fatal(err)
	}
	worst := strings.Repeat("\x01😀", 2000)
	saved := 0
	for i := 0; i < MaxQuickReplies; i++ {
		_, err = s.SaveQuickReply(QuickReplyInput{Shortcut: fmt.Sprintf("larga%d", i), Text: worst})
		if errors.Is(err, ErrQuickReplyFull) {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		saved++
	}
	if saved == 0 || saved >= MaxQuickReplies {
		t.Fatalf("frases largas guardadas = %d", saved)
	}
	if _, err = s.SaveQuickReply(QuickReplyInput{ID: small.ID, Shortcut: "corta", Text: worst}); !errors.Is(err, ErrQuickReplyFull) {
		t.Fatalf("actualizar hasta superar el tope = %v", err)
	}
	items, err := s.ListQuickReplies()
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != saved+1 {
		t.Fatalf("la lista cambió tras el rechazo: %d, se esperaban %d", len(items), saved+1)
	}
	for _, item := range items {
		if item.ID == small.ID && item.Text != "texto" {
			t.Fatal("la actualización rechazada dejó cambios parciales")
		}
	}
	if _, err = s.SaveQuickReply(QuickReplyInput{ID: small.ID, Shortcut: "corta", Text: "texto más largo"}); err != nil {
		t.Fatalf("una actualización que cabe fue rechazada: %v", err)
	}
}

func TestQuickRepliesMigrationFromLegacyPlainBase(t *testing.T) {
	dir := t.TempDir()
	legacyChats(t, dir, 5)
	s := openEncrypted(t, dir, encKey(2))
	defer s.Close()
	assertHistory(t, s, 5)
	if _, err := s.SaveQuickReply(QuickReplyInput{Shortcut: "hola", Text: "Buenos días"}); err != nil {
		t.Fatal(err)
	}
}
