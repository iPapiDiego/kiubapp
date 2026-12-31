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
	"whatsapp-app/sidecar/internal/linkpreview"
	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/readingdiag"
	"whatsapp-app/sidecar/internal/securedb"
	"whatsapp-app/sidecar/internal/store"
	chatsync "whatsapp-app/sidecar/internal/sync"
)

type Emit func(string, any)
type Client struct {
	readingDiag          *readingdiag.Logger
	newChats             newChatCache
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
	restoreOutcome       string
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
	events := &startupEvents{emit: emit}
	restoreOutcome, err := restoreAtStartup(dir, master, events)
	if err != nil {
		return nil, err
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
	hooks := events.securedbHooks()
	if err := checkMigrationSpace(dir, hooks); err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "session.db")
	key := master.Derive("session.db")
	if _, err := securedb.Migrate(context.Background(), path, key, hooks); err != nil {
		clear(key[:])
		return nil, err
	}
	if err := migrateChatsForBackup(dir, master, hooks); err != nil {
		clear(key[:])
		return nil, err
	}
	if err := ensureBackupAtStartup(dir, master, events); err != nil {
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
	finishSkipAtStartup(dir)
	if err := markStartupAccount(dir, chats); err != nil {
		chats.Close()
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
	c := &Client{operations: newOperationGate(ctx), eventEpoch: 1, state: "starting", client: &whatsmeowConnection{cli}, db: db, container: container, emitRaw: emit, ctx: ctx, cancel: cancel, unreadWake: make(chan struct{}, 1), unreadDone: make(chan struct{}), unreadLoopEnd: make(chan struct{}), unreadFlush: make(chan chan struct{}), unreadInterval: unreadInterval, restoreOutcome: restoreOutcome}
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
	c.readingDiag = readingdiag.Open(dir)
	if c.readingDiag != nil {
		c.syncer.Diagnostic = c.readingDiag.Log
	}
	c.syncer.VerifyGroupAdmin = c.verifyGroupAdmin
	c.syncer.DecryptVote = c.decryptPollVote
	c.syncer.DecryptEdit = c.decryptEdit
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
	if state == "logged_out" {
		c.newChats.clear()
	}
	c.emit("state", c.statusData(state))
}
func (c *Client) State() string { c.mu.Lock(); defer c.mu.Unlock(); return c.state }

// Close cancela las operaciones y espera antes de cerrar SQLite.
func (c *Client) Close() {
	c.mu.Lock()
	c.closing = true
	c.mu.Unlock()
	c.invalidateAvatarSession()
	c.operations.block()
	c.cancel()
	if c.syncer != nil {
		c.syncer.CancelVerifications()
	}
	c.resetMuteTimer(true)
	<-c.operations.block()
	if c.syncer != nil {
		c.syncer.ClearPresence()
	}
	c.wg.Wait()
	c.stopUnreadLoop()
	c.client.disconnect()
	if c.readingDiag != nil {
		c.readingDiag.Close()
	}
	if c.syncer != nil {
		c.syncer.ClearPresence()
	}
	_ = c.db.Close()
	if c.chats != nil {
		_ = c.chats.Close()
	}
}
