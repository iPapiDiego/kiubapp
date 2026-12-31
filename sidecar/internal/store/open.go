package store

import (
	"context"
	"path/filepath"
	"time"
	"whatsapp-app/sidecar/internal/securedb"
)

// AppMetadataDDL crea la tabla de metadatos de la cuenta si no existe.
const AppMetadataDDL = `CREATE TABLE IF NOT EXISTS app_metadata (key TEXT PRIMARY KEY,value TEXT NOT NULL)`

func Open(dir string) (*Store, error) { return OpenWithKey(dir, TestKey()) }

// OpenWithKey migrates and opens chats.db using a key derived from master.
func OpenWithKey(dir string, master securedb.Key) (*Store, error) {
	return OpenWithKeyHooks(dir, master, securedb.Hooks{})
}

// OpenWithKeyHooks reports migration steps to the caller.
func OpenWithKeyHooks(dir string, master securedb.Key, hooks securedb.Hooks) (*Store, error) {
	if master == (securedb.Key{}) {
		return nil, securedb.ErrKey
	}
	p := filepath.Join(dir, "chats.db")
	key := master.Derive("chats.db")
	clear(master[:])
	if _, err := securedb.Migrate(context.Background(), p, key, hooks); err != nil {
		return nil, err
	}
	db, e := securedb.Open(p, key, securedb.Options{WAL: true, MaxConns: 1})
	if e != nil {
		return nil, e
	}
	if _, e = db.Exec(`PRAGMA synchronous=NORMAL`); e != nil {
		db.Close()
		return nil, e
	}

	_, e = db.Exec(draftSchema + AppMetadataDDL + `; CREATE TABLE IF NOT EXISTS chats (jid TEXT PRIMARY KEY, data BLOB NOT NULL); CREATE TABLE IF NOT EXISTS last_message (jid TEXT PRIMARY KEY REFERENCES chats(jid) ON DELETE CASCADE, id TEXT NOT NULL);`)
	if e != nil {
		db.Close()
		return nil, e
	}
	s := &Store{db: db, path: p, key: key}
	if e = s.migrateMessages(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.migrateControls(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.migrateF5(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.migrateCalls(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.migratePinned(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.migrateHistoryPending(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.migrateActions(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.migrateQuickReplies(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.migrateOutgoing(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.pruneStickerLibrary(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.repairAllPreviews(); e != nil {
		db.Close()
		return nil, e
	}
	repairCtx, cancelRepair := context.WithTimeout(context.Background(), 2*time.Second)
	_ = s.repairOldUnread(repairCtx)
	cancelRepair()
	readDB, e := securedb.Open(p, key, securedb.Options{ReadOnly: true, MaxConns: 4})
	if e != nil {
		db.Close()
		return nil, e
	}
	s.readDB = readDB
	// Building the optional index can scan a large history. It is atomic and
	// retryable, so do it after opening; queries remain correct without it.
	indexCtx, cancelIndex := context.WithCancel(context.Background())
	s.indexCancel = cancelIndex
	// The index is optional and atomic: cancellation or failure leaves queries
	// correct, and the next launch can safely retry it.
	go func() { _ = s.createGalleryIndexContext(indexCtx) }()
	return s, nil
}
