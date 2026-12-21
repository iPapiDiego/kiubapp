package waclient

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

type fakeConnection struct {
	mu              sync.Mutex
	channels        []chan whatsmeow.QRChannelItem
	connectCount    int
	disconnectCount int
	hasSession      bool
	logoutFn        func(context.Context) error
	deleted         bool
	deleteErr       error
}

func (f *fakeConnection) hasDevice() bool { return f.hasSession }
func (f *fakeConnection) connect(context.Context) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.connectCount++
	return nil
}
func (f *fakeConnection) disconnect() { f.mu.Lock(); defer f.mu.Unlock(); f.disconnectCount++ }
func (f *fakeConnection) qrChannel(ctx context.Context) (<-chan whatsmeow.QRChannelItem, error) {
	ch := make(chan whatsmeow.QRChannelItem, 8)
	f.mu.Lock()
	f.channels = append(f.channels, ch)
	f.mu.Unlock()
	// El simulador termina el canal al cancelar, como whatsmeow.
	go func() { <-ctx.Done() }()
	return ch, nil
}
func (f *fakeConnection) pairPhone(context.Context, string) (string, error) { return "test-code", nil }
func (f *fakeConnection) logout(ctx context.Context) error                  { return f.logoutFn(ctx) }
func (f *fakeConnection) deleteDevice(context.Context) error                { f.deleted = true; return f.deleteErr }
func (f *fakeConnection) channel(i int) chan whatsmeow.QRChannelItem {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.channels) <= i {
		return nil
	}
	return f.channels[i]
}
func (f *fakeConnection) counts() (int, int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.connectCount, f.disconnectCount
}

func waitFor(t *testing.T, condition func() bool) {
	t.Helper()
	deadline := time.After(2 * time.Second)
	ticker := time.NewTicker(time.Millisecond)
	defer ticker.Stop()
	for {
		if condition() {
			return
		}
		select {
		case <-ticker.C:
		case <-deadline:
			t.Fatal("tiempo agotado esperando el resultado")
		}
	}
}
func clientWithFake(t *testing.T, f *fakeConnection, emit Emit) *Client {
	t.Helper()
	c, err := Open(t.TempDir(), emit)
	if err != nil {
		t.Fatal(err)
	}
	c.client = f
	t.Cleanup(c.Close)
	return c
}

func TestPairQRIdempotenteYRotacion(t *testing.T) {
	f := &fakeConnection{}
	eventsCh := make(chan map[string]any, 8)
	c := clientWithFake(t, f, func(event string, data any) {
		if event == "qr" {
			eventsCh <- data.(map[string]any)
		}
	})
	if err := c.Pair(""); err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { return f.channel(0) != nil })
	if err := c.Pair(""); err != nil {
		t.Fatal(err)
	}
	channel := f.channel(0)
	channel <- whatsmeow.QRChannelItem{Event: "code", Code: "fixture-one", Timeout: 60 * time.Second}
	channel <- whatsmeow.QRChannelItem{Event: "code", Code: "fixture-two", Timeout: 20 * time.Second}
	for _, seconds := range []int{60, 20} {
		select {
		case event := <-eventsCh:
			if event["expires_in"] != seconds {
				t.Fatalf("plazo incorrecto: %v", event["expires_in"])
			}
		case <-time.After(2 * time.Second):
			t.Fatal("no llegó QR")
		}
	}
	if connects, disconnects := f.counts(); connects != 1 || disconnects != 0 {
		t.Fatalf("reinicio inesperado: %d %d", connects, disconnects)
	}
	channel <- whatsmeow.QRChannelItem{Event: "timeout"}
	waitFor(t, func() bool { c.mu.Lock(); defer c.mu.Unlock(); return !c.pairing })
	if err := c.Pair(""); err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { connects, _ := f.counts(); return f.channel(1) != nil && connects == 2 })
	if connects, _ := f.counts(); connects != 2 {
		t.Fatalf("no se reinició tras el timeout: %d", connects)
	}
	// Cerrar el canal simula el fin natural del segundo intento antes de Close.
	close(f.channel(1))
}

func TestLogoutTimeoutEliminaSesion(t *testing.T) {
	f := &fakeConnection{hasSession: true, logoutFn: func(ctx context.Context) error { <-ctx.Done(); return ctx.Err() }}
	c := clientWithFake(t, f, func(string, any) {})
	if err := c.logout(5 * time.Millisecond); !errors.Is(err, ErrLogoutTimeout) {
		t.Fatalf("error inesperado: %v", err)
	}
	if !f.deleted || c.State() != "logged_out" {
		t.Fatal("no se eliminó la sesión o no se actualizó el estado")
	}
}
func TestLogoutTimeoutInformaErrorDeBorrado(t *testing.T) {
	f := &fakeConnection{hasSession: true, deleteErr: errors.New("fallo"), logoutFn: func(ctx context.Context) error { <-ctx.Done(); return ctx.Err() }}
	c := clientWithFake(t, f, func(string, any) {})
	if err := c.logout(5 * time.Millisecond); !errors.Is(err, ErrLocalDelete) {
		t.Fatalf("error inesperado: %v", err)
	}
}
func TestEventosDeEstado(t *testing.T) {
	f := &fakeConnection{}
	c := clientWithFake(t, f, func(string, any) {})
	for _, tc := range []struct {
		event any
		state string
	}{{&events.Connected{}, "connected"}, {&events.Disconnected{}, "disconnected"}, {&events.PairSuccess{}, "connecting"}, {&events.LoggedOut{}, "logged_out"}} {
		c.onEvent(tc.event)
		if c.State() != tc.state {
			t.Fatalf("estado esperado %s", tc.state)
		}
	}
}
func TestLogoutAsincrono(t *testing.T) {
	started := make(chan struct{})
	release := make(chan struct{})
	result := make(chan error, 1)
	f := &fakeConnection{hasSession: true, logoutFn: func(ctx context.Context) error {
		close(started)
		select {
		case <-release:
			return errors.New("fallo remoto")
		case <-ctx.Done():
			return ctx.Err()
		}
	}}
	c := clientWithFake(t, f, func(string, any) {})
	if err := c.BeginLogout(func(err error) { result <- err }); err != nil {
		t.Fatal(err)
	}
	<-started
	if err := c.Pair(""); err == nil {
		t.Fatal("se admitió la vinculación durante el cierre")
	}
	if err := c.BeginLogout(func(error) {}); !errors.Is(err, ErrLogoutBusy) {
		t.Fatalf("error inesperado: %v", err)
	}
	close(release)
	if err := <-result; err == nil {
		t.Fatal("no se informó el fallo remoto")
	}
}

func TestPairQRMantieneConexionDeTelefono(t *testing.T) {
	f := &fakeConnection{}
	gotQR := make(chan struct{}, 1)
	c := clientWithFake(t, f, func(event string, data any) {
		if event == "qr" {
			gotQR <- struct{}{}
		}
	})
	if err := c.Pair("12345678"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { return f.channel(0) != nil })
	if err := c.Pair(""); err != nil {
		t.Fatal(err)
	}
	channel := f.channel(0)
	channel <- whatsmeow.QRChannelItem{Event: "code", Code: "fixture", Timeout: 10 * time.Second}
	select {
	case <-gotQR:
	case <-time.After(2 * time.Second):
		t.Fatal("no llegó QR")
	}
	if connects, disconnects := f.counts(); connects != 1 || disconnects != 0 {
		t.Fatalf("se reinició la conexión: %d %d", connects, disconnects)
	}
	close(channel)
}

func TestResuelveLIDDesdeAlmacen(t *testing.T) {
	c, err := Open(t.TempDir(), func(string, any) {})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	lid := types.NewJID("123", types.HiddenUserServer)
	pn := types.NewJID("51912942303", types.DefaultUserServer)
	if err = c.container.LIDMap.PutLIDMapping(context.Background(), lid, pn); err != nil {
		t.Fatal("no se pudo guardar correspondencia")
	}
	if name := c.syncer.FallbackName(lid); name != "+51 912 942 303" {
		t.Fatal("no se resolvió el LID")
	}
}

func TestCommunityTree(t *testing.T) {
	parent := &types.GroupInfo{JID: types.NewJID("123", types.GroupServer), GroupParent: types.GroupParent{IsParent: true}, GroupName: types.GroupName{Name: "Comunidad"}, ParticipantCount: 9}
	child := &types.GroupLinkTarget{JID: types.NewJID("456", types.GroupServer), GroupName: types.GroupName{Name: "Anuncios"}, GroupIsDefaultSub: types.GroupIsDefaultSub{IsDefaultSubGroup: true}}
	result := buildCommunity(parent, []*types.GroupLinkTarget{child}, map[types.JID]*types.GroupInfo{}, func(string) *store.Last { return nil })
	if result.MemberCount != 9 || len(result.Groups) != 1 || !result.Groups[0].IsAnnouncement || result.Groups[0].Name != "Anuncios" {
		t.Fatal("community mapping")
	}
}

func TestPhotoUnsupported(t *testing.T) {
	c := &Client{}
	_, err := c.F5("profile_set_photo", protocol.F5Args{})
	if !errors.Is(err, ErrUnsupported) {
		t.Fatal("photo must be unsupported")
	}
}
