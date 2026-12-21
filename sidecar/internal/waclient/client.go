// Package waclient gestiona la conexión de WhatsApp y su almacén privado.
package waclient

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"sync"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	_ "modernc.org/sqlite"
	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/store"
	chatsync "whatsapp-app/sidecar/internal/sync"
)

type Emit func(string, any)
type Client struct {
	eventEpoch           uint64
	operations           *operationGate
	groupAdmins          *groupAdminVerifier
	mu                   sync.Mutex
	presenceMu           sync.Mutex
	chats                *store.Store
	syncer               *chatsync.Engine
	dataDir              string
	media                *media.Cache
	state                string
	profileName          string
	recoveryRunning      bool
	historyRequested     bool
	newslettersRequested bool
	closing              bool
	pairing              bool
	pairPhone            string
	pairCancel           context.CancelFunc
	pairDone             chan struct{}
	container            *sqlstore.Container
	client               connection
	loggingOut           bool
	db                   *sql.DB
	emit                 Emit
	ctx                  context.Context
	cancel               context.CancelFunc
	wg                   sync.WaitGroup
}

// Open abre el almacén privado SQLite e inicializa el cliente.
func Open(dir string, emit Emit) (*Client, error) {
	return OpenWithCache(dir, filepath.Join(dir, "media-cache"), emit)
}

// OpenWithCache separa la caché de multimedia de los datos de sesión.
func OpenWithCache(dir, cacheDir string, emit Emit) (*Client, error) {
	if dir == "" {
		return nil, errors.New("data directory required")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	if err := os.Chmod(dir, 0700); err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "session.db")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err = f.Chmod(0600); err != nil {
		f.Close()
		return nil, err
	}
	if err = f.Close(); err != nil {
		return nil, err
	}
	uri := (&url.URL{Scheme: "file", Path: path}).String() + "?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)"
	db, err := sql.Open("sqlite", uri)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	container := sqlstore.NewWithDB(db, "sqlite3", nil)
	ctx, cancel := context.WithCancel(context.Background())
	if err = container.Upgrade(ctx); err != nil {
		cancel()
		db.Close()
		return nil, err
	}
	device, err := container.GetFirstDevice(ctx)
	if err != nil {
		cancel()
		db.Close()
		return nil, err
	}
	chats, err := store.Open(dir)
	if err != nil {
		cancel()
		db.Close()
		return nil, err
	}
	mediaCache, err := media.Open(cacheDir)
	if err != nil {
		chats.Close()
		cancel()
		db.Close()
		return nil, err
	}
	cli := whatsmeow.NewClient(device, nil)
	c := &Client{operations: newOperationGate(ctx), eventEpoch: 1, state: "starting", client: &whatsmeowConnection{cli}, db: db, container: container, emit: emit, ctx: ctx, cancel: cancel}
	c.groupAdmins = newGroupAdminVerifier(func(ctx context.Context, group types.JID) (*types.GroupInfo, error) {
		cli := c.currentWA()
		if cli == nil || !cli.IsConnected() {
			return nil, errors.New("unavailable")
		}
		return cli.GetGroupInfo(ctx, group)
	})
	c.chats = chats
	c.profileName = device.PushName
	c.media = mediaCache
	c.dataDir = dir
	c.syncer = &chatsync.Engine{Store: chats, Emit: emit, OwnJID: func() types.JID {
		if current := c.currentWA(); current != nil {
			return current.Store.GetJID().ToNonAD()
		}
		return types.JID{}
	}, ResolveLID: func(jid types.JID) types.JID {
		lid, err := container.LIDMap.GetLIDForPN(ctx, jid)
		if err != nil {
			return types.JID{}
		}
		return lid
	}, ResolvePN: func(jid types.JID) types.JID {
		pn, err := container.LIDMap.GetPNForLID(ctx, jid)
		if err != nil {
			return types.JID{}
		}
		return pn
	}, Name: func(jid types.JID) string {
		if jid.Server == types.NewsletterServer || jid.Server == types.BroadcastServer {
			return ""
		}
		current := c.currentWA()
		if current == nil {
			return ""
		}
		return c.contactName(ctx, current, jid)
	}}
	c.syncer.VerifyGroupAdmin = c.verifyGroupAdmin
	cli.EmitAppStateEventsOnFullSync = true
	cli.EnableAutoReconnect = true
	cli.InitialAutoReconnect = true
	cli.AddEventHandler(func(event any) { c.onConnectionEvent(1, event) })
	return c, nil
}
func (c *Client) setState(state string) {
	c.mu.Lock()
	c.state = state
	if state == "logged_out" {
		c.profileName = ""
		c.recoveryRunning = false
		c.historyRequested = false
		c.newslettersRequested = false
	}
	c.mu.Unlock()
	c.emit("state", map[string]any{"state": state, "history": c.HistoryState()})
}
func (c *Client) State() string { c.mu.Lock(); defer c.mu.Unlock(); return c.state }

// Start publica el estado inicial y reconecta una sesión existente.
func (c *Client) Start() {
	parent, finish, ok := c.startOperation()
	if !ok {
		return
	}
	c.setState("starting")
	if !c.client.hasDevice() {
		c.setState("unpaired")
		finish()
		return
	}
	c.setState("connecting")
	initialClient := c.client
	go func() {
		defer finish()
		if initialClient.connect(parent) != nil && parent.Err() == nil {
			c.setState("disconnected")
			c.emitError("connect_failed", "Connection failed")
		}
	}()
}
func (c *Client) onEvent(event any) {
	c.mu.Lock()
	epoch := c.eventEpoch
	c.mu.Unlock()
	c.onConnectionEvent(epoch, event)
}

// Connection epochs reject callbacks queued by a disconnected account.
func (c *Client) onConnectionEvent(epoch uint64, event any) {
	if loggedOut, ok := event.(*events.LoggedOut); ok && (!loggedOut.OnConnect || loggedOut.Reason.IsLoggedOut()) {
		_ = c.beginLogoutForEpoch(true, epoch, func(error) {})
		return
	}
	c.mu.Lock()
	if c.closing || epoch != c.eventEpoch {
		c.mu.Unlock()
		return
	}
	_, finish, ok := c.operations.start()
	c.mu.Unlock()
	if !ok {
		return
	}
	defer finish()
	if _, ok := event.(*events.LoggedOut); ok {
		c.setState("disconnected")
		return
	}

	if v, ok := event.(*events.PushNameSetting); ok && v.Action != nil {
		c.mu.Lock()
		c.profileName = v.Action.GetName()
		c.mu.Unlock()
	}
	if info, ok := event.(*events.GroupInfo); ok && c.groupAdmins != nil {
		c.groupAdmins.invalidate(info.JID)
	}
	if c.syncer != nil {
		c.syncer.Handle(event)
	}
	switch event.(type) {
	case *events.Connected:
		c.setState("connected")
		c.startRecovery()
	case *events.HistorySync:
		c.setState(c.State())
	case *events.Disconnected:
		c.setState("disconnected")
	case *events.PairSuccess:
		c.emit("paired", map[string]any{})
		c.setState("connecting")
	}
}
func (c *Client) emitError(code, message string) {
	c.emit("error", map[string]any{"code": code, "message": message})
}

// ErrLogoutTimeout indica que venció el plazo de cierre remoto.
var ErrLogoutTimeout = errors.New("logout timeout")
var ErrLogoutBusy = errors.New("logout in progress")
var ErrLocalDelete = errors.New("local session deletion failed")

const logoutTimeout = 15 * time.Second
const localDeleteTimeout = 5 * time.Second

// BeginLogout ejecuta el cierre sin bloquear el lector de órdenes.
func (c *Client) BeginLogout(done func(error)) error {
	return c.beginLogout(false, done)
}
func (c *Client) beginLogout(remote bool, done func(error)) error {
	return c.beginLogoutForEpoch(remote, 0, done)
}
func (c *Client) beginLogoutForEpoch(remote bool, epoch uint64, done func(error)) error {
	c.mu.Lock()
	if c.loggingOut || c.closing || (epoch != 0 && epoch != c.eventEpoch) {
		c.mu.Unlock()
		return ErrLogoutBusy
	}
	c.loggingOut = true
	c.operations.block()
	c.wg.Add(1)
	c.mu.Unlock()
	if remote {
		c.setState("logged_out")
	}
	go func() {
		defer c.wg.Done()
		err := c.operations.stop(localDeleteTimeout)
		if err == nil {
			c.stopPair()
			if remote {
				err = c.remoteLogout()
			} else {
				err = c.logout(logoutTimeout)
			}
		} else {
			err = ErrLocalDelete
		}
		if err == nil || errors.Is(err, ErrLogoutTimeout) {
			c.operations.reset()
		}
		c.mu.Lock()
		c.loggingOut = false
		c.mu.Unlock()
		done(err)
	}()
	return nil
}

// remoteLogout handles a confirmed revocation without attempting another network logout.
func (c *Client) remoteLogout() error {
	c.client.disconnect()
	if err := c.clearSessionData(); err != nil {
		return ErrLocalDelete
	}
	if c.chats != nil {
		if err := c.chats.Clear(); err != nil {
			return ErrLocalDelete
		}
	}
	if err := os.RemoveAll(filepath.Join(c.dataDir, "avatars")); err != nil {
		return ErrLocalDelete
	}
	if c.media != nil {
		if err := c.media.Clear(); err != nil {
			return ErrLocalDelete
		}
	}
	if c.groupAdmins != nil {
		c.groupAdmins.clear()
	}
	if c.syncer != nil {
		c.syncer.ResetAccount()
	}
	c.replaceConnection()
	c.mu.Lock()
	c.profileName = ""
	c.historyRequested = false
	c.newslettersRequested = false
	c.mu.Unlock()
	c.setState("logged_out")
	return nil
}

func (c *Client) logout(timeout time.Duration) error {
	c.stopPair()
	if c.syncer != nil {
		c.syncer.ClearPresence()
	}
	if !c.client.hasDevice() {
		c.client.disconnect()
		if err := c.clearSessionData(); err != nil {
			return ErrLocalDelete
		}
		if c.chats != nil {
			if err := c.chats.Clear(); err != nil {
				return ErrLocalDelete
			}
			if err := os.RemoveAll(filepath.Join(c.dataDir, "avatars")); err != nil {
				return ErrLocalDelete
			}
		}
		if c.media != nil {
			if err := c.media.Clear(); err != nil {
				return ErrLocalDelete
			}
		}
		c.replaceConnection()
		c.resetAccountMemory()
		c.setState("logged_out")
		return nil
	}
	ctx, cancel := context.WithTimeout(c.ctx, timeout)
	err := c.client.logout(ctx)
	timedOut := errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded)
	cancel()
	if timedOut {
		c.client.disconnect()
		// La eliminación usa otro contexto porque el plazo de red ya ha vencido.
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), localDeleteTimeout)
		cleanupErr := c.client.deleteDevice(cleanupCtx)
		cleanupCancel()
		if cleanupErr != nil {
			return ErrLocalDelete
		}
	} else if err != nil {
		return errors.New("logout failed")
	}
	c.client.disconnect()
	if err := c.clearSessionData(); err != nil {
		return ErrLocalDelete
	}
	if c.chats != nil {
		if err := c.chats.Clear(); err != nil {
			return ErrLocalDelete
		}
		if err := os.RemoveAll(filepath.Join(c.dataDir, "avatars")); err != nil {
			return ErrLocalDelete
		}
	}
	if c.media != nil {
		if err := c.media.Clear(); err != nil {
			return ErrLocalDelete
		}
	}
	c.replaceConnection()
	c.resetAccountMemory()
	c.setState("logged_out")
	if timedOut {
		return ErrLogoutTimeout
	}
	return nil
}

// Close cancela las operaciones y espera antes de cerrar SQLite.
func (c *Client) Close() {
	c.mu.Lock()
	c.closing = true
	c.mu.Unlock()
	c.operations.block()
	c.cancel()
	<-c.operations.block()
	if c.syncer != nil {
		c.syncer.ClearPresence()
	}
	c.wg.Wait()
	c.client.disconnect()
	if c.syncer != nil {
		c.syncer.ClearPresence()
	}
	_ = c.db.Close()
	if c.chats != nil {
		_ = c.chats.Close()
	}
}

// Chats devuelve la página de chats almacenados localmente.
func (c *Client) Chats(q store.Query) (store.Page, error) {
	_, finish, ok := c.startOperation()
	if !ok {
		return store.Page{}, errors.New("operation unavailable")
	}
	defer finish()
	if ids, err := c.chats.LIDChats(); err == nil {
		for _, id := range ids {
			if jid, err := types.ParseJID(id); err == nil {
				c.syncer.Canonical(jid)
			}
		}
	}
	p, err := c.chats.List(q)
	if err != nil {
		return p, err
	}
	for i := range p.Chats {
		chat := &p.Chats[i]
		jid, err := types.ParseJID(chat.JID)
		if err != nil {
			continue
		}
		kind := store.KindForJID(jid)
		if kind != "direct" || chat.Kind == "" {
			chat.Kind = kind
		}
		fallback := c.syncer.FallbackName(jid)
		if chat.Name == "" || chat.Name == chat.JID || (store.IsFallbackName(chat.Name) && chat.Name != fallback) {
			chat.Name = fallback
		}
	}
	return p, nil
}

func (c *Client) currentWA() *whatsmeow.Client {
	c.mu.Lock()
	defer c.mu.Unlock()
	conn, ok := c.client.(*whatsmeowConnection)
	if !ok {
		return nil
	}
	return conn.client
}

// HistoryState indica el nivel de sincronización inicial observado.
func (c *Client) HistoryState() string {
	if c.chats == nil {
		return "missing"
	}
	return c.chats.HistoryState()
}

func (c *Client) resetAccountMemory() {
	if c.groupAdmins != nil {
		c.groupAdmins.clear()
	}
	if c.syncer != nil {
		c.syncer.ResetAccount()
	}
	c.mu.Lock()
	c.profileName = ""
	c.historyRequested = false
	c.newslettersRequested = false
	c.mu.Unlock()
}

// replaceConnection advances the epoch while account work is blocked.
func (c *Client) replaceConnection() {
	c.mu.Lock()
	c.eventEpoch++
	epoch := c.eventEpoch
	c.client = newConnection(c.container, func(event any) { c.onConnectionEvent(epoch, event) })
	c.mu.Unlock()
}
