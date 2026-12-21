// Package waclient owns the WhatsApp connection and its private session store.
package waclient

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"sync"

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
	pairCancel context.CancelFunc
	pairDone   chan struct{}
	container  *sqlstore.Container
	client     *whatsmeow.Client
	db         *sql.DB
	emit       Emit
	ctx        context.Context
	cancel     context.CancelFunc
	wg         sync.WaitGroup
}

// Open creates or opens the private SQLite store and initializes the client.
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
	c := &Client{state: "starting", client: whatsmeow.NewClient(device, nil), db: db, container: container, emit: emit, ctx: ctx, cancel: cancel}
	c.configureClient()
	return c, nil
}
func (c *Client) configureClient() {
	c.client.EnableAutoReconnect = true
	c.client.InitialAutoReconnect = true
	c.client.AddEventHandler(c.onEvent)
}

func (c *Client) setState(state string) {
	c.mu.Lock()
	c.state = state
	c.mu.Unlock()
	c.emit("state", map[string]any{"state": state})
}
func (c *Client) State() string { c.mu.Lock(); defer c.mu.Unlock(); return c.state }

// Start emits the initial state and reconnects an existing session asynchronously.
func (c *Client) Start() {
	c.setState("starting")
	if c.client.Store.ID == nil {
		c.setState("unpaired")
		return
	}
	c.setState("connecting")
	c.wg.Add(1)
	go func() {
		defer c.wg.Done()
		if c.client.ConnectContext(c.ctx) != nil && c.ctx.Err() == nil {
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

// Logout unlinks the active device; failed remote logout leaves its session intact.
func (c *Client) Logout() error {
	c.stopPair()
	if c.client.Store.ID == nil {
		c.client.Disconnect()
		c.setState("logged_out")
		return nil
	}
	if err := c.client.Logout(c.ctx); err != nil {
		return errors.New("logout failed")
	}
	c.client = whatsmeow.NewClient(c.container.NewDevice(), nil)
	c.configureClient()
	c.setState("logged_out")
	return nil
}

// Close disconnects and waits for background work before closing SQLite.
func (c *Client) Close() { c.cancel(); c.client.Disconnect(); c.wg.Wait(); _ = c.db.Close() }
