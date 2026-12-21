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
	"go.mau.fi/whatsmeow/types/events"
	_ "modernc.org/sqlite"
)

type Emit func(string, any)
type Client struct {
	mu         sync.Mutex
	state      string
	pairing    bool
	pairPhone  string
	pairCancel context.CancelFunc
	pairDone   chan struct{}
	container  *sqlstore.Container
	client     connection
	loggingOut bool
	db         *sql.DB
	emit       Emit
	ctx        context.Context
	cancel     context.CancelFunc
	wg         sync.WaitGroup
}

// Open abre el almacén privado SQLite e inicializa el cliente.
func Open(dir string, emit Emit) (*Client, error) {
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
	cli := whatsmeow.NewClient(device, nil)
	c := &Client{state: "starting", client: &whatsmeowConnection{cli}, db: db, container: container, emit: emit, ctx: ctx, cancel: cancel}
	cli.EnableAutoReconnect = true
	cli.InitialAutoReconnect = true
	cli.AddEventHandler(c.onEvent)
	return c, nil
}
func (c *Client) setState(state string) {
	c.mu.Lock()
	c.state = state
	c.mu.Unlock()
	c.emit("state", map[string]any{"state": state})
}
func (c *Client) State() string { c.mu.Lock(); defer c.mu.Unlock(); return c.state }

// Start publica el estado inicial y reconecta una sesión existente.
func (c *Client) Start() {
	c.setState("starting")
	if !c.client.hasDevice() {
		c.setState("unpaired")
		return
	}
	c.setState("connecting")
	c.wg.Add(1)
	initialClient := c.client
	go func() {
		defer c.wg.Done()
		if initialClient.connect(c.ctx) != nil && c.ctx.Err() == nil {
			c.setState("disconnected")
			c.emitError("connect_failed", "Connection failed")
		}
	}()
}
func (c *Client) onEvent(event any) {
	switch event.(type) {
	case *events.Connected:
		c.setState("connected")
	case *events.Disconnected:
		c.setState("disconnected")
	case *events.LoggedOut:
		c.setState("logged_out")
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
	c.mu.Lock()
	if c.loggingOut {
		c.mu.Unlock()
		return ErrLogoutBusy
	}
	c.loggingOut = true
	c.wg.Add(1)
	c.mu.Unlock()
	go func() {
		defer c.wg.Done()
		err := c.logout(logoutTimeout)
		c.mu.Lock()
		c.loggingOut = false
		c.mu.Unlock()
		done(err)
	}()
	return nil
}

func (c *Client) logout(timeout time.Duration) error {
	c.stopPair()
	if !c.client.hasDevice() {
		c.client.disconnect()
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
	c.client = newConnection(c.container, c.onEvent)
	c.setState("logged_out")
	if timedOut {
		return ErrLogoutTimeout
	}
	return nil
}

// Close cancela las operaciones y espera antes de cerrar SQLite.
func (c *Client) Close() { c.cancel(); c.wg.Wait(); c.client.disconnect(); _ = c.db.Close() }
