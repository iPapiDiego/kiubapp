// Package waclient gestiona la conexión de WhatsApp y su almacén privado.
package waclient

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/linkpreview"
	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/securedb"
	"whatsapp-app/sidecar/internal/store"
	chatsync "whatsapp-app/sidecar/internal/sync"
)

type Emit func(string, any)
type Client struct {
	fetchLinkPreview     func(context.Context, string) (*linkpreview.Preview, error)
	previewRequests      previewRequests
	linkPreviews         *linkpreview.Cache
	eventEpoch           uint64
	operations           *operationGate
	groupAdmins          *groupAdminVerifier
	groups               groupCache
	avatarMu             sync.Mutex
	avatarSeq            uint64
	avatarSession        uint64
	avatarInFlight       map[avatarDownloadKey]uint64
	mu                   sync.Mutex
	presenceMu           sync.Mutex
	watched              types.JID // chat directo abierto; protegido por mu
	wantAvailable        bool      // última disponibilidad pedida por la app; protegido por mu
	textFlightsMu        sync.Mutex
	appStateMu           sync.Mutex
	mutes                muteTimer
	textFlights          map[string]*textFlight
	chats                *store.Store
	syncer               *chatsync.Engine
	dataDir              string
	media                *media.Cache
	state                string
	profileName          string
	recoveryRunning      bool
	historyRequested     bool
	newslettersRequested bool
	historyMu            sync.Mutex
	historyDraining      bool
	historyDrainAgain    bool
	historyTicking       bool
	historyDownload      func(context.Context, *waE2E.HistorySyncNotification) (*waHistorySync.HistorySync, error)
	historyReceipt       func(context.Context, string)
	historyPending       map[string]*historyFlight
	olderTimeout         time.Duration
	closing              bool
	pairing              bool
	pairPhone            string
	pairCancel           context.CancelFunc
	pairDone             chan struct{}
	container            *sqlstore.Container
	client               connection
	loggingOut           bool
	drainTimeout         time.Duration
	db                   *sql.DB
	emitRaw              Emit
	lastUnread           int
	unreadWake           chan struct{}
	unreadDone           chan struct{}
	unreadLoopEnd        chan struct{}
	unreadFlush          chan chan struct{}
	unreadStop           sync.Once
	unreadDirty          atomic.Bool
	unreadRecalcs        atomic.Int64
	unreadInterval       time.Duration
	ctx                  context.Context
	cancel               context.CancelFunc
	wg                   sync.WaitGroup
	names                nameState
}

// Open abre el almacén privado SQLite e inicializa el cliente.
func Open(dir string, emit Emit) (*Client, error) {
	return OpenWithCache(dir, filepath.Join(dir, "media-cache"), emit)
}

// OpenWithCache separa la caché de multimedia de los datos de sesión.
func OpenWithCache(dir, cacheDir string, emit Emit) (*Client, error) {
	return OpenWithKey(dir, cacheDir, store.TestKey(), emit)
}

// OpenWithKey opens the session and chat databases using independent derived keys.
func OpenWithKey(dir, cacheDir string, master securedb.Key, emit Emit) (*Client, error) {
	if master == (securedb.Key{}) {
		return nil, securedb.ErrKey
	}
	defer clear(master[:])
	if dir == "" {
		return nil, errors.New("data directory required")
	}
	for _, name := range []string{"session.db", "chats.db"} {
		if err := securedb.Check(context.Background(), filepath.Join(dir, name), master.Derive(name)); err != nil {
			return nil, err
		}
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	if err := os.Chmod(dir, 0700); err != nil {
		return nil, err
	}
	migrationReported := false
	hooks := securedb.Hooks{Step: func(step string) error {
		if step == "copy" && emit != nil && !migrationReported {
			migrationReported = true
			emit("storage_state", map[string]any{"phase": "migrating"})
		}
		return nil
	}}
	if err := checkMigrationSpace(dir, hooks); err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "session.db")
	key := master.Derive("session.db")
	if _, err := securedb.Migrate(context.Background(), path, key, hooks); err != nil {
		clear(key[:])
		return nil, err
	}
	db, err := securedb.Open(path, key, securedb.Options{WAL: true, MaxConns: 1})
	clear(key[:])
	if err != nil {
		return nil, err
	}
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
	chats, err := store.OpenWithKeyHooks(dir, master, hooks)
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
	configureHistoryDeviceProps()
	cli := whatsmeow.NewClient(device, nil)
	c := &Client{operations: newOperationGate(ctx), eventEpoch: 1, state: "starting", client: &whatsmeowConnection{cli}, db: db, container: container, emitRaw: emit, ctx: ctx, cancel: cancel, unreadWake: make(chan struct{}, 1), unreadDone: make(chan struct{}), unreadLoopEnd: make(chan struct{}), unreadFlush: make(chan chan struct{}), unreadInterval: unreadInterval}
	c.linkPreviews = linkpreview.NewCache()
	c.groupAdmins = newGroupAdminVerifier(func(ctx context.Context, group types.JID) (*types.GroupInfo, error) {
		cli := c.currentWA()
		if cli == nil || !cli.IsConnected() {
			return nil, errors.New("unavailable")
		}
		return cli.GetGroupInfo(ctx, group)
	})
	c.chats = chats
	// Aún no hay envíos en curso: repara filas y mensajes atascados en pending.
	// Un fallo aquí no impide arrancar.
	_ = chats.RepairPending()
	c.profileName = device.PushName
	c.media = mediaCache
	c.dataDir = dir
	c.syncer = &chatsync.Engine{Store: chats, Emit: c.emit, Now: time.Now, OwnJID: func() types.JID {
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
	c.syncer.DecryptVote = c.decryptPollVote
	c.syncer.Removed = func(chat, id string) { _ = mediaCache.Remove(chat, id) }
	c.syncer.FetchGroup = c.fetchGroupInfo
	cli.EmitAppStateEventsOnFullSync = true
	cli.EnableAutoReconnect = true
	cli.InitialAutoReconnect = true
	configureHistoryDownload(cli)
	configureDelivery(cli)
	cli.AddEventHandler(func(event any) { c.onConnectionEvent(1, event) })
	go c.unreadLoop()
	return c, nil
}
func (c *Client) emit(event string, data any) {
	// Tras un reinicio el avance vuelve a contar desde cero: mostrar lo ya guardado.
	if progress, ok := data.(map[string]any); ok && event == "sync_progress" && c.chats != nil {
		if count, _ := progress["chats"].(int); c.chats.ChatTotal() > count {
			progress["chats"] = c.chats.ChatTotal()
		}
	}
	if c.emitRaw != nil {
		c.emitRaw(event, c.namedUpsert(event, data))
	}
	if event == "chat_upsert" {
		c.noteMute(data)
	}
	switch event {
	case "state", "chat_upsert", "chat_remove", "message_upsert":
		c.scheduleUnread()
	}
}
func (c *Client) setState(state string) {
	c.mu.Lock()
	c.state = state
	if state == "disconnected" || state == "logged_out" {
		c.wantAvailable = false
	}
	if state == "logged_out" {
		c.profileName = ""
		c.recoveryRunning = false
		c.historyRequested = false
		c.newslettersRequested = false
		c.historyMu.Lock()
		c.historyPending = nil
		c.historyMu.Unlock()
	}
	c.mu.Unlock()
	c.emit("state", c.statusData(state))
}
func (c *Client) State() string { c.mu.Lock(); defer c.mu.Unlock(); return c.state }

// Start publica el estado inicial y reconecta una sesión existente.
func (c *Client) Start() {
	parent, finish, ok := c.startOperation()
	if !ok {
		return
	}
	c.setState("starting")
	c.startLocalLIDRecovery()
	c.refreshMutes()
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
	if _, ok := event.(*events.PushNameSetting); ok {
		// Sin nombre visible SendPresence fallaba; se repite fuera del manejador.
		c.retryPresence()
	}
	c.invalidatePictureEvent(event)
	c.forgetGroups(event)
	if c.syncer != nil {
		c.syncer.Handle(event)
	}
	switch event.(type) {
	case *events.Connected:
		c.setState("connected")
		c.refreshMutes()
		c.resetNameLookup()
		c.startRecovery()
		c.startHistoryTicker()
		c.drainHistory()
	case *events.Message:
		c.noteHistoryNotification(event.(*events.Message))
	case *events.HistorySync:
		c.setState(c.State())
	case *events.Disconnected:
		cutForwardBatches()
		c.setState("disconnected")
	case *events.PairSuccess:
		if c.chats != nil {
			_ = c.chats.MarkHistoryLinked(time.Now())
		}
		c.emit("paired", map[string]any{})
		c.setState("connecting")
	}
}
func (c *Client) emitError(code, message string) {
	c.emit("error", map[string]any{"code": code, "message": message})
}

// ErrLogoutTimeout indica que venció el plazo de cierre remoto; lo local sí se borró.
var ErrLogoutTimeout = errors.New("logout timeout")

// ErrRemoteLogout indica que WhatsApp no confirmó el cierre; lo local sí se borró.
var ErrRemoteLogout = errors.New("remote logout unconfirmed")
var ErrLogoutBusy = errors.New("logout in progress")
var ErrLocalDelete = errors.New("local session deletion failed")

// La suma de los plazos queda por debajo de los 30 s que espera Rust.
const logoutTimeout = 10 * time.Second
const localDeleteTimeout = 5 * time.Second
const logoutDrainTimeout = 3 * time.Second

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
	c.invalidateAvatarSession()
	c.emit("avatar_clear", nil)
	if remote {
		c.setState("logged_out")
	}
	go func() {
		defer c.wg.Done()
		// Una operación lenta no impide cerrar: purgeLocalData repite el borrado.
		_ = c.operations.stop(logoutDrainTimeout)
		c.stopPair()
		var err error
		if remote {
			err = c.remoteLogout()
		} else {
			err = c.logout(logoutTimeout)
		}
		c.operations.reopen()
		c.emit("avatar_reopen", nil)
		c.mu.Lock()
		c.loggingOut = false
		closing := c.closing
		c.mu.Unlock()
		if !remote && !closing && errors.Is(err, ErrLocalDelete) {
			c.resumeAfterFailedLogout()
		}
		done(err)
	}()
	return nil
}

// resumeAfterFailedLogout reconecta la sesión que no se pudo borrar.
func (c *Client) resumeAfterFailedLogout() {
	if c.client.hasDevice() {
		c.Start()
		return
	}
	c.setState("disconnected")
}

// logout cierra en WhatsApp y borra en local; el borrado ocurre aunque la red falle.
func (c *Client) logout(timeout time.Duration) error {
	c.linkPreviews.Clear()
	c.stopPair()
	if c.syncer != nil {
		c.syncer.ClearPresence()
	}
	var remoteErr error
	if c.client.hasDevice() {
		ctx, cancel := context.WithTimeout(c.ctx, timeout)
		err := c.client.logout(ctx)
		if errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded) {
			remoteErr = ErrLogoutTimeout
		} else if err != nil {
			remoteErr = ErrRemoteLogout
		}
		cancel()
	}
	c.client.disconnect()
	if remoteErr != nil {
		// Otro contexto: el de red puede haber vencido.
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), localDeleteTimeout)
		cleanupErr := c.client.deleteDevice(cleanupCtx)
		cleanupCancel()
		if cleanupErr != nil {
			return ErrLocalDelete
		}
	}
	if err := c.purgeLocalData(true); err != nil {
		return err
	}
	c.replaceConnection()
	c.resetAccountMemory()
	c.setState("logged_out")
	c.flushUnread()
	return remoteErr
}

// Close cancela las operaciones y espera antes de cerrar SQLite.
func (c *Client) Close() {
	c.mu.Lock()
	c.closing = true
	c.mu.Unlock()
	c.invalidateAvatarSession()
	c.operations.block()
	c.cancel()
	c.resetMuteTimer(true)
	<-c.operations.block()
	if c.syncer != nil {
		c.syncer.ClearPresence()
	}
	c.wg.Wait()
	c.stopUnreadLoop()
	c.client.disconnect()
	if c.syncer != nil {
		c.syncer.ClearPresence()
	}
	_ = c.db.Close()
	if c.chats != nil {
		_ = c.chats.Close()
	}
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
