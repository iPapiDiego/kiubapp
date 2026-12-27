// RUTA FINAL: sidecar/internal/waclient/rich_send_test.go
// Al colocar: copiar sin el sufijo .txt. Contrato en .pipeline/logs/v160-t3g-pruebas.md
package waclient

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"image"
	"image/jpeg"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/protocol"
)

const richClientID = "a4d278af-4338-4c13-9861-8902f7d0f40e"
const richMessageID = "A4D278AF43384C1398618902F7D0F40E"
const richDest = "222@s.whatsapp.net"

type richFake struct {
	mu       sync.Mutex
	sent     []*waE2E.Message
	ids      []string
	uploaded [][]byte
	kinds    []whatsmeow.MediaType
	failSend atomic.Bool
	gate     chan struct{}
}

func (f *richFake) net() *mediaNet {
	return &mediaNet{
		own: types.NewJID("999", types.DefaultUserServer),
		upload: func(_ context.Context, data []byte, kind whatsmeow.MediaType) (whatsmeow.UploadResponse, error) {
			f.mu.Lock()
			defer f.mu.Unlock()
			f.uploaded, f.kinds = append(f.uploaded, append([]byte(nil), data...)), append(f.kinds, kind)
			return whatsmeow.UploadResponse{URL: "https://mmg.example/x", DirectPath: "/x", MediaKey: []byte{1}, FileEncSHA256: []byte{2}, FileSHA256: []byte{3}, FileLength: uint64(len(data))}, nil
		},
		send: func(ctx context.Context, _ types.JID, m *waE2E.Message, extra ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
			if f.gate != nil {
				select {
				case <-f.gate:
				case <-ctx.Done():
					return whatsmeow.SendResponse{}, ctx.Err()
				}
			}
			if f.failSend.Load() {
				return whatsmeow.SendResponse{}, errors.New("cut")
			}
			f.mu.Lock()
			defer f.mu.Unlock()
			f.sent = append(f.sent, proto.Clone(m).(*waE2E.Message))
			if len(extra) == 1 {
				f.ids = append(f.ids, extra[0].ID)
			}
			return whatsmeow.SendResponse{}, nil
		},
	}
}

func richClient(t *testing.T) *Client {
	t.Helper()
	c := clientWithFake(t, &fakeConnection{}, func(string, any) {})
	cache, err := media.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	c.media = cache
	return c
}

func richArgs(t *testing.T, cmd string, args map[string]any) protocol.SendArgs {
	t.Helper()
	line, _ := json.Marshal(map[string]any{"v": 1, "id": "1", "cmd": cmd, "args": args})
	c, problem := protocol.Parse(line)
	if problem != nil {
		t.Fatal(problem.Code)
	}
	return c.Send
}

func pollArgs(t *testing.T) protocol.SendArgs {
	return richArgs(t, "send_poll", map[string]any{"chat_jid": richDest, "client_id": richClientID, "question": "¿Qué?", "options": []string{"A", "B"}, "multiple": false, "reply_to": nil})
}

func destJID() types.JID { return types.NewJID("222", types.DefaultUserServer) }

func oneRow(t *testing.T, c *Client, status string) {
	t.Helper()
	page, err := c.chats.ListMessages(richDest, 10, nil)
	if err != nil || len(page.Messages) != 1 || page.Messages[0].ID != richMessageID || page.Messages[0].Status == nil || *page.Messages[0].Status != status {
		t.Fatalf("quería una fila %s: %+v %v", status, page.Messages, err)
	}
}

func TestPollRetryKeepsIDAndSecretWithoutDuplicating(t *testing.T) {
	c, f := richClient(t), &richFake{}
	f.failSend.Store(true)
	if _, err := c.sendRich(context.Background(), "send_poll", destJID(), pollArgs(t), f.net()); err == nil {
		t.Fatal("el envío debía fallar")
	}
	oneRow(t, c, "failed")
	m, _ := c.chats.GetMessage(richDest, richMessageID)
	stored := &waE2E.Message{}
	if err := proto.Unmarshal(m.RetryPayload, stored); err != nil || len(stored.GetMessageContextInfo().GetMessageSecret()) != 32 {
		t.Fatalf("el secreto debe guardarse antes de enviar: %v", err)
	}
	f.failSend.Store(false)
	if _, err := c.retryOutgoing(context.Background(), destJID(), richClientID, f.net()); err != nil {
		t.Fatal(err)
	}
	if _, err := c.retryOutgoing(context.Background(), destJID(), richClientID, f.net()); err != nil {
		t.Fatal(err)
	}
	oneRow(t, c, "sent")
	if len(f.sent) != 1 || f.ids[0] != richMessageID || !bytes.Equal(f.sent[0].GetMessageContextInfo().GetMessageSecret(), stored.GetMessageContextInfo().GetMessageSecret()) {
		t.Fatalf("envíos %d %v", len(f.sent), f.ids)
	}
}

func TestPollConcurrentAttemptsSendOnce(t *testing.T) {
	c, f, args := richClient(t), &richFake{gate: make(chan struct{})}, pollArgs(t)
	var wg sync.WaitGroup
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _ = c.sendRich(context.Background(), "send_poll", destJID(), args, f.net())
		}()
	}
	time.Sleep(50 * time.Millisecond)
	close(f.gate)
	wg.Wait()
	if len(f.sent) != 1 {
		t.Fatalf("enviados %d", len(f.sent))
	}
	oneRow(t, c, "sent")
}

func TestRetryRefusesOtherChat(t *testing.T) {
	c, f := richClient(t), &richFake{}
	f.failSend.Store(true)
	_, _ = c.sendRich(context.Background(), "send_poll", destJID(), pollArgs(t), f.net())
	f.failSend.Store(false)
	if _, err := c.retryOutgoing(context.Background(), types.NewJID("333", types.DefaultUserServer), richClientID, f.net()); err == nil || len(f.sent) != 0 {
		t.Fatalf("no puede salir por otro chat: %v", err)
	}
}

func TestLocationBodyAndOffline(t *testing.T) {
	c, f := richClient(t), &richFake{}
	args := richArgs(t, "send_location", map[string]any{"chat_jid": richDest, "client_id": richClientID, "latitude": 19.4326, "longitude": -99.1332, "name": "Zócalo", "reply_to": nil})
	if _, err := c.sendRich(context.Background(), "send_location", destJID(), args, nil); !errors.Is(err, ErrOffline) {
		t.Fatalf("sin red: %v", err)
	}
	oneRow(t, c, "failed")
	if _, err := c.retryOutgoing(context.Background(), destJID(), richClientID, f.net()); err != nil {
		t.Fatal(err)
	}
	x := f.sent[0].GetLocationMessage()
	if x.GetDegreesLatitude() != 19.4326 || x.GetDegreesLongitude() != -99.1332 || x.GetName() != "Zócalo" || x.GetURL() != "" {
		t.Fatalf("%+v", x)
	}
}

func TestAccountSwitchMidSendLeavesNothing(t *testing.T) {
	f := &fakeConnection{logoutFn: func(context.Context) error { return nil }}
	c := clientWithFake(t, f, func(string, any) {})
	net := &richFake{gate: make(chan struct{})}
	args := pollArgs(t)
	ctx, finish, ok := c.operations.start()
	if !ok {
		t.Fatal("start")
	}
	sent := make(chan error, 1)
	go func() {
		_, err := c.sendRich(ctx, "send_poll", destJID(), args, net.net())
		finish()
		sent <- err
	}()
	time.Sleep(50 * time.Millisecond)
	done := make(chan error, 1)
	if err := c.BeginLogout(func(err error) { done <- err }); err != nil {
		t.Fatal(err)
	}
	for _, ch := range []chan error{sent, done} {
		select {
		case <-ch:
		case <-time.After(3 * time.Second):
			t.Fatal("bloqueado")
		}
	}
	page, err := c.chats.ListMessages(richDest, 10, nil)
	if err != nil || len(page.Messages) != 0 || len(net.sent) != 0 {
		t.Fatalf("quedó rastro de la cuenta anterior: %+v %v", page.Messages, err)
	}
}

func stickerFile(t *testing.T) string {
	t.Helper()
	vp8x := []byte{0, 0, 0, 0, 0xff, 0x01, 0, 0xff, 0x01, 0}
	body := append([]byte("WEBPVP8X"), binary.LittleEndian.AppendUint32(nil, 10)...)
	body = append(body, vp8x...)
	body = append(append(body, []byte("VP8 ")...), binary.LittleEndian.AppendUint32(nil, 16)...)
	body = append(body, make([]byte, 16)...)
	data := append(append([]byte("RIFF"), binary.LittleEndian.AppendUint32(nil, uint32(len(body)))...), body...)
	path := filepath.Join(t.TempDir(), "s.webp")
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestStickerImportSendAndRetry(t *testing.T) {
	c, f := richClient(t), &richFake{}
	sticker, err := c.importSticker(stickerFile(t))
	if err != nil || len(sticker.ID) != 64 || sticker.Width != 512 || !sticker.Saved {
		t.Fatalf("%+v %v", sticker, err)
	}
	args := richArgs(t, "send_sticker", map[string]any{"chat_jid": richDest, "client_id": richClientID, "sticker_id": sticker.ID, "reply_to": nil})
	f.failSend.Store(true)
	_, _ = c.sendRich(context.Background(), "send_sticker", destJID(), args, f.net())
	oneRow(t, c, "failed")
	f.failSend.Store(false)
	if _, err := c.retryOutgoing(context.Background(), destJID(), richClientID, f.net()); err != nil {
		t.Fatal(err)
	}
	x := f.sent[0].GetStickerMessage()
	if x.GetMimetype() != "image/webp" || x.GetWidth() != 512 || f.kinds[0] != whatsmeow.MediaImage {
		t.Fatalf("%+v", x)
	}
	oneRow(t, c, "sent")
}

func TestStatusPhotoUploadsWithoutMetadata(t *testing.T) {
	c, f := richClient(t), &richFake{}
	var b bytes.Buffer
	if err := jpeg.Encode(&b, image.NewRGBA(image.Rect(0, 0, 8, 8)), nil); err != nil {
		t.Fatal(err)
	}
	payload := []byte("Exif\x00\x00GPS-SECRETO")
	raw := append([]byte{0xff, 0xd8, 0xff, 0xe1, 0, byte(len(payload) + 2)}, payload...)
	raw = append(raw, b.Bytes()[2:]...)
	path := filepath.Join(t.TempDir(), "p.jpg")
	if err := os.WriteFile(path, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	id, caption := richClientID, "Hola"
	args := protocol.F5Args{Path: &path, Caption: &caption, ClientID: &id}
	for i := 0; i < 2; i++ {
		if _, err := c.postStatusPhoto(context.Background(), args, f.net()); err != nil {
			t.Fatal(err)
		}
	}
	if len(f.sent) != 1 || len(f.uploaded) != 1 {
		t.Fatalf("publicado %d veces", len(f.sent))
	}
	if bytes.Contains(f.uploaded[0], []byte("GPS-SECRETO")) || bytes.Contains(f.sent[0].GetImageMessage().GetJPEGThumbnail(), []byte("GPS-SECRETO")) {
		t.Fatal("se subieron metadatos")
	}
	item, _, err := c.chats.Status("999@s.whatsapp.net", richMessageID)
	if err != nil || item.Kind != "image" || item.Text == nil || *item.Text != caption {
		t.Fatalf("Mi estado: %+v %v", item, err)
	}
}
