package waclient

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"image"
	"image/jpeg"
	"path/filepath"
	"reflect"
	"testing"
	"time"
	"unsafe"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/securedb"
	"whatsapp-app/sidecar/internal/store"
)

const (
	linkURL      = "https://example.com/nota"
	linkClientID = "a4d278af-4338-4c13-9861-8902f7d0f40e"
	unknownToken = "0f8b6a52-2a43-4c7e-9d3b-5b2f7c1e8a90"
)

// linkCache localiza la caché del cliente por su tipo (*linkpreview.Cache) para
// que este paquete compile antes de que exista linkpreview. No depende del
// nombre del campo.
func linkCache(t *testing.T, c *Client) reflect.Value {
	t.Helper()
	v := reflect.ValueOf(c).Elem()
	for i := range v.NumField() {
		field := v.Field(i)
		if field.Type().String() != "*linkpreview.Cache" {
			continue
		}
		cache := reflect.NewAt(field.Type(), unsafe.Pointer(field.UnsafeAddr())).Elem()
		if cache.IsNil() {
			t.Fatal("Open no crea la caché de vistas previas")
		}
		return cache
	}
	t.Fatal("falta la implementación: Client no tiene un campo *linkpreview.Cache")
	return reflect.Value{}
}

// putPreview mete una vista como la que habría obtenido el sidecar.
func putPreview(t *testing.T, c *Client, url string, thumb []byte) string {
	t.Helper()
	put := linkCache(t, c).MethodByName("Put")
	preview := reflect.New(put.Type().In(0)).Elem()
	for name, value := range map[string]any{
		"URL": url, "Domain": "example.com", "Title": "Título", "Description": "Descripción",
		"Thumb": thumb, "Width": 800, "Height": 400,
	} {
		preview.FieldByName(name).Set(reflect.ValueOf(value))
	}
	return put.Call([]reflect.Value{preview})[0].String()
}

// sendWithToken arma la orden desde JSON, como llega del protocolo.
func sendWithToken(t *testing.T, chat types.JID, text, token string, extra map[string]any) protocol.Conversation {
	t.Helper()
	fields := map[string]any{"chat_jid": chat.String(), "text": text, "client_id": linkClientID, "link_preview_token": token}
	for key, value := range extra {
		fields[key] = value
	}
	raw, err := json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}
	var args protocol.Conversation
	if err := json.Unmarshal(raw, &args); err != nil {
		t.Fatal(err)
	}
	return args
}

type linkSender struct {
	bodies []*waE2E.Message
	fail   int
}

func (s *linkSender) send(_ context.Context, _ types.JID, body *waE2E.Message, _ ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
	s.bodies = append(s.bodies, proto.Clone(body).(*waE2E.Message))
	if len(s.bodies) <= s.fail {
		return whatsmeow.SendResponse{}, errors.New("offline")
	}
	return whatsmeow.SendResponse{}, nil
}

func jpegThumb(t *testing.T) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := jpeg.Encode(&b, image.NewRGBA(image.Rect(0, 0, 64, 32)), nil); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func directChat() types.JID { return types.NewJID("34600000001", types.DefaultUserServer) }

func storedRow(t *testing.T, c *Client) store.Message {
	t.Helper()
	row, err := c.chats.FindClient(linkClientID)
	if err != nil {
		t.Fatal(err)
	}
	return row
}

func assertLinkBody(t *testing.T, body *waE2E.Message, text string, thumb []byte) {
	t.Helper()
	x := body.GetExtendedTextMessage()
	if x.GetText() != text || x.GetMatchedText() != linkURL || x.GetTitle() != "Título" || x.GetDescription() != "Descripción" {
		t.Fatalf("cuerpo sin los datos del enlace: %v", body)
	}
	if !bytes.Equal(x.GetJPEGThumbnail(), thumb) {
		t.Fatalf("miniatura: %d bytes, want %d", len(x.GetJPEGThumbnail()), len(thumb))
	}
}

func assertStoredLink(t *testing.T, row store.Message, hasThumb bool) {
	t.Helper()
	want := store.LinkPreview{URL: linkURL, Domain: "example.com", Title: "Título", Description: "Descripción", HasThumb: hasThumb, Width: 800, Height: 400}
	if row.Link == nil || *row.Link != want {
		t.Fatalf("la burbuja propia no tiene la tarjeta: %+v", row.Link)
	}
}

func assertPlainText(t *testing.T, c *Client, sender *linkSender, text string) {
	t.Helper()
	if len(sender.bodies) != 1 || sender.bodies[0].GetConversation() != text || sender.bodies[0].GetExtendedTextMessage() != nil {
		t.Fatalf("debía ir como texto simple: %v", sender.bodies)
	}
	if link := storedRow(t, c).Link; link != nil {
		t.Fatalf("tarjeta inesperada: %+v", link)
	}
}

func TestSendTextWithLinkTokenCarriesThePreview(t *testing.T) {
	for name, thumb := range map[string][]byte{"con imagen": jpegThumb(t), "sin imagen": nil} {
		t.Run(name, func(t *testing.T) {
			var emitted []store.Message
			c := clientWithFake(t, &fakeConnection{}, func(event string, data any) {
				if m, ok := data.(map[string]any); ok && event == "message_upsert" {
					if row, ok := m["message"].(store.Message); ok {
						emitted = append(emitted, row)
					}
				}
			})
			text := "mira " + linkURL
			token := putPreview(t, c, linkURL, thumb)
			jid, sender := directChat(), &linkSender{}
			if _, err := c.sendTextOnce(context.Background(), jid, jid, sendWithToken(t, jid, text, token, nil), sender.send); err != nil {
				t.Fatal(err)
			}
			assertLinkBody(t, sender.bodies[0], text, thumb)
			assertStoredLink(t, storedRow(t, c), thumb != nil)
			if len(emitted) == 0 {
				t.Fatal("sin message_upsert")
			}
			assertStoredLink(t, emitted[0], thumb != nil)
		})
	}
}

func TestSendTextWithUnknownTokenStaysPlain(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid, sender, text := directChat(), &linkSender{}, "mira "+linkURL
	if _, err := c.sendTextOnce(context.Background(), jid, jid, sendWithToken(t, jid, text, unknownToken, nil), sender.send); err != nil {
		t.Fatal(err)
	}
	assertPlainText(t, c, sender, text)
}

func TestSendTextWithTokenOfAnotherURLStaysPlain(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid, sender, text := directChat(), &linkSender{}, "mira https://otro.example.org/"
	token := putPreview(t, c, linkURL, nil)
	if _, err := c.sendTextOnce(context.Background(), jid, jid, sendWithToken(t, jid, text, token, nil), sender.send); err != nil {
		t.Fatal(err)
	}
	assertPlainText(t, c, sender, text)
}

func TestSendTextWithLinkTokenKeepsQuote(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid, sender := directChat(), &linkSender{}
	original := "original"
	if err := c.chats.PutMessage(store.Message{ID: "QUOTED", ChatJID: jid.String(), SenderJID: jid.String(), Kind: "text", Text: &original}); err != nil {
		t.Fatal(err)
	}
	token := putPreview(t, c, linkURL, nil)
	args := sendWithToken(t, jid, linkURL, token, map[string]any{"reply_to": "QUOTED"})
	if _, err := c.sendTextOnce(context.Background(), jid, jid, args, sender.send); err != nil {
		t.Fatal(err)
	}
	assertLinkBody(t, sender.bodies[0], linkURL, nil)
	if id := sender.bodies[0].GetExtendedTextMessage().GetContextInfo().GetStanzaID(); id != "QUOTED" {
		t.Fatalf("cita perdida: %q", id)
	}
	row := storedRow(t, c)
	assertStoredLink(t, row, false)
	if row.Quoted == nil || row.Quoted.ID != "QUOTED" {
		t.Fatalf("cita guardada: %+v", row.Quoted)
	}
}

func TestSendTextWithLinkTokenKeepsMentions(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid, sender := types.NewJID("120363000000000001", types.GroupServer), &linkSender{}
	text, mention := "@34600000001 "+linkURL, "34600000001@s.whatsapp.net"
	token := putPreview(t, c, linkURL, nil)
	args := sendWithToken(t, jid, text, token, map[string]any{"mentions": []string{mention}})
	if _, err := c.sendTextOnce(context.Background(), jid, jid, args, sender.send); err != nil {
		t.Fatal(err)
	}
	assertLinkBody(t, sender.bodies[0], text, nil)
	if got := contextMentions(sender.bodies[0]); len(got) != 1 || got[0] != mention {
		t.Fatalf("menciones: %v", got)
	}
	if row := storedRow(t, c); len(row.Mentions) != 1 {
		t.Fatalf("menciones guardadas: %v", row.Mentions)
	}
}

func TestSendTextRetryKeepsThePreviewAfterTheCacheIsCleared(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid, sender, thumb := directChat(), &linkSender{fail: 1}, jpegThumb(t)
	token := putPreview(t, c, linkURL, thumb)
	args := sendWithToken(t, jid, linkURL, token, nil)
	if _, err := c.sendTextOnce(context.Background(), jid, jid, args, sender.send); err == nil {
		t.Fatal("el primer envío debía fallar")
	}
	linkCache(t, c).MethodByName("Clear").Call(nil)
	if _, err := c.sendTextOnce(context.Background(), jid, jid, args, sender.send); err != nil {
		t.Fatal(err)
	}
	if len(sender.bodies) != 2 || !proto.Equal(sender.bodies[0], sender.bodies[1]) {
		t.Fatalf("el reintento cambió el cuerpo: %v", sender.bodies)
	}
	assertLinkBody(t, sender.bodies[1], linkURL, thumb)
	assertStoredLink(t, storedRow(t, c), true)
}

// rejectThumbWrites hace que SaveMedia falle sin tocar producción: un trigger
// en chats.db aborta toda escritura en media_sources.
func rejectThumbWrites(t *testing.T, c *Client) {
	t.Helper()
	db, err := securedb.Open(filepath.Join(c.dataDir, "chats.db"), store.TestKey().Derive("chats.db"), securedb.Options{WAL: true})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec("CREATE TRIGGER no_thumb BEFORE INSERT ON media_sources BEGIN SELECT RAISE(ABORT, 'sin miniatura'); END"); err != nil {
		t.Fatal(err)
	}
	if c.chats.SaveMedia("x", "y", &waE2E.Message{}) == nil {
		t.Fatal("el trigger no hace fallar SaveMedia")
	}
}

func TestSendTextStillGoesWhenTheThumbnailCannotBeSaved(t *testing.T) {
	c := clientWithFake(t, &fakeConnection{}, nil)
	jid, sender := directChat(), &linkSender{}
	token := putPreview(t, c, linkURL, jpegThumb(t))
	rejectThumbWrites(t, c)
	_, err := c.sendTextOnce(context.Background(), jid, jid, sendWithToken(t, jid, linkURL, token, nil), sender.send)
	if err != nil || len(sender.bodies) != 1 {
		t.Fatalf("el texto no se envió: %d envíos, %v", len(sender.bodies), err)
	}
	if row := storedRow(t, c); row.Status == nil || *row.Status != "sent" {
		t.Fatalf("el mensaje quedó sin terminar: %+v", row.Status)
	}
}

func TestLogoutClearsTheLinkPreviewCache(t *testing.T) {
	f := &fakeConnection{hasSession: true, logoutFn: func(context.Context) error { return nil }}
	c := clientWithFake(t, f, nil)
	token := putPreview(t, c, linkURL, nil)
	cache := linkCache(t, c)
	// Se conserva la caché original: el cierre puede vaciarla o sustituirla.
	before := reflect.ValueOf(cache.Interface())
	if err := c.logout(time.Second); err != nil {
		t.Fatal(err)
	}
	after := linkCache(t, c)
	get := after.MethodByName("Get")
	if after.Pointer() != before.Pointer() {
		return
	}
	if get.Call([]reflect.Value{reflect.ValueOf(token), reflect.ValueOf(linkURL)})[1].Bool() {
		t.Fatal("cerrar sesión no vació la caché de vistas previas")
	}
}
