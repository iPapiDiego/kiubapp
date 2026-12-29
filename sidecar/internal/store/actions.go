package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

const (
	// receiptsPerMessage cubre un grupo lleno; receiptsTotal acota la tabla.
	receiptsPerMessage = 1025
	receiptsTotal      = 100000
)

// Receipt guarda cuándo una persona recibió, leyó o reprodujo un mensaje propio.
type Receipt struct {
	User        string
	DeliveredAt int64
	ReadAt      int64
	PlayedAt    int64
}

// Los disparadores mantienen recibos y borrados «para mí» junto a su mensaje sin
// tocar cada ruta que inserta, mueve o borra filas.
const actionsSchema = `
CREATE TABLE IF NOT EXISTS message_receipts(chat_jid TEXT NOT NULL,message_id TEXT NOT NULL,user TEXT NOT NULL,delivered_at INTEGER NOT NULL DEFAULT 0,read_at INTEGER NOT NULL DEFAULT 0,played_at INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(chat_jid,message_id,user));
CREATE TABLE IF NOT EXISTS deleted_for_me(chat_jid TEXT NOT NULL,id TEXT NOT NULL,PRIMARY KEY(chat_jid,id));
CREATE TRIGGER IF NOT EXISTS receipts_follow_delete AFTER DELETE ON messages BEGIN DELETE FROM message_receipts WHERE chat_jid=OLD.chat_jid AND message_id=OLD.id; END;
CREATE TRIGGER IF NOT EXISTS receipts_follow_move AFTER UPDATE OF chat_jid ON messages BEGIN UPDATE OR IGNORE message_receipts SET chat_jid=NEW.chat_jid WHERE chat_jid=OLD.chat_jid AND message_id=OLD.id; END;
CREATE TRIGGER IF NOT EXISTS skip_deleted_message BEFORE INSERT ON messages WHEN EXISTS(SELECT 1 FROM deleted_for_me WHERE chat_jid=NEW.chat_jid AND id=NEW.id) BEGIN SELECT RAISE(IGNORE); END;
CREATE TRIGGER IF NOT EXISTS skip_deleted_media BEFORE INSERT ON media_sources WHEN EXISTS(SELECT 1 FROM deleted_for_me WHERE chat_jid=NEW.chat_jid AND id=NEW.id) BEGIN SELECT RAISE(IGNORE); END;
CREATE TRIGGER IF NOT EXISTS deleted_follow_alias AFTER INSERT ON chat_aliases BEGIN UPDATE OR IGNORE deleted_for_me SET chat_jid=NEW.pn WHERE chat_jid=NEW.lid; END;
`

func (s *Store) migrateActions() error {
	if _, err := s.db.Exec(actionsSchema); err != nil {
		return err
	}
	// Desde cuándo se guardan recibos: lo anterior no tiene datos.
	_, err := s.db.Exec(`INSERT OR IGNORE INTO app_metadata(key,value) VALUES('receipts_since',CAST(strftime('%s','now') AS TEXT))`)
	return err
}

// ReceiptsSince es el momento desde el que hay recibos guardados.
func (s *Store) ReceiptsSince() int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	var since int64
	// Vaciar la cuenta borra la marca: se vuelve a poner al consultarla.
	_, _ = s.db.Exec(`INSERT OR IGNORE INTO app_metadata(key,value) VALUES('receipts_since',CAST(strftime('%s','now') AS TEXT))`)
	_ = s.db.QueryRow(`SELECT CAST(value AS INTEGER) FROM app_metadata WHERE key='receipts_since'`).Scan(&since)
	return since
}

// PutReceipt anota un recibo de un mensaje propio; kind es delivered, read o played.
// Conserva la primera hora de cada paso.
func (s *Store) PutReceipt(chat, id, user, kind string, at int64) error {
	column := map[string]string{"delivered": "delivered_at", "read": "read_at", "played": "played_at"}[kind]
	if column == "" || user == "" || at <= 0 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	query := strings.ReplaceAll(`INSERT INTO message_receipts(chat_jid,message_id,user,COLUMN) SELECT ?,?,?,?
 WHERE EXISTS(SELECT 1 FROM messages WHERE chat_jid=? AND id=? AND json_extract(data,'$.from_me')=1)
 AND (SELECT COUNT(*) FROM message_receipts WHERE chat_jid=? AND message_id=? AND user!=?)<?
 ON CONFLICT(chat_jid,message_id,user) DO UPDATE SET COLUMN=excluded.COLUMN WHERE COLUMN=0 OR COLUMN>excluded.COLUMN`, "COLUMN", column)
	result, err := s.db.Exec(query, chat, id, user, at, chat, id, chat, id, user, receiptsPerMessage)
	if err != nil {
		return err
	}
	if rows, _ := result.RowsAffected(); rows > 0 {
		s.receiptWrites++
		if s.receiptWrites%500 == 0 {
			_, err = s.db.Exec(`DELETE FROM message_receipts WHERE rowid<=(SELECT rowid FROM message_receipts ORDER BY rowid DESC LIMIT 1 OFFSET ?)`, receiptsTotal)
		}
	}
	return err
}

// Receipts devuelve los recibos guardados de un mensaje.
func (s *Store) Receipts(chat, id string) ([]Receipt, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT user,delivered_at,read_at,played_at FROM message_receipts WHERE chat_jid=? AND message_id=?`, chat, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Receipt{}
	for rows.Next() {
		var r Receipt
		if err = rows.Scan(&r.User, &r.DeliveredAt, &r.ReadAt, &r.PlayedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// DeletedForMe indica si el mensaje se eliminó «para mí» y no debe volver.
func (s *Store) DeletedForMe(chat, id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	var one int
	return s.db.QueryRow(`SELECT 1 FROM deleted_for_me WHERE chat_jid=? AND id=?`, chat, id).Scan(&one) == nil
}

// DeleteForMe borra el mensaje con su archivo descrito, reacciones y fijado, y
// deja constancia para que el historial no lo recupere. Devuelve el chat si
// cambió su fila y si era el mensaje fijado.
func (s *Store) DeleteForMe(chat, id string) (row *Chat, unpinned bool, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return nil, false, err
	}
	defer tx.Rollback()
	wasUnread := false
	var raw []byte
	err = tx.QueryRow(`SELECT data FROM messages WHERE chat_jid=? AND id=?`, chat, id).Scan(&raw)
	if err == nil {
		var m Message
		if err = unmarshalStoredMessage(raw, &m); err != nil {
			return nil, false, err
		}
		cursor, cursorErr := readCursorFrom(tx, chat)
		if cursorErr != nil {
			return nil, false, cursorErr
		}
		wasUnread = CountsUnread(m) && !cursor.reads(m.Timestamp, m.ID)
	} else if !errors.Is(err, sql.ErrNoRows) {
		return nil, false, err
	}
	if _, err = tx.Exec(`INSERT OR IGNORE INTO deleted_for_me(chat_jid,id) VALUES(?,?)`, chat, id); err != nil {
		return nil, false, err
	}
	for _, q := range []string{
		`DELETE FROM messages WHERE chat_jid=? AND id=?`,
		`DELETE FROM pending_receipts WHERE chat_jid=? AND id=?`,
		`DELETE FROM media_sources WHERE chat_jid=? AND id=?`,
		`DELETE FROM reactions WHERE chat_jid=? AND message_id=?`,
		`DELETE FROM poll_votes WHERE chat_jid=? AND message_id=?`,
	} {
		if _, err = tx.Exec(q, chat, id); err != nil {
			return nil, false, err
		}
	}
	result, err := tx.Exec(`DELETE FROM pinned_messages WHERE chat_jid=? AND message_id=?`, chat, id)
	if err != nil {
		return nil, false, err
	}
	n, _ := result.RowsAffected()
	if err = tx.Commit(); err != nil {
		return nil, false, err
	}
	row, err = s.dropLast(chat, id, wasUnread)
	return row, n > 0, err
}

// dropLast pone en la fila el mensaje anterior si el borrado era el último y
// descuenta del contador un entrante no leído que ya no existe.
func (s *Store) dropLast(chat, id string, wasUnread bool) (*Chat, error) {
	c, err := s.get(chat)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	changed := false
	if wasUnread && c.Unread > 0 {
		c.Unread--
		changed = true
	}
	if c.Last == nil || c.Last.ID != id {
		if !changed {
			return nil, nil
		}
		return &c, s.put(c)
	}
	var data []byte
	var m Message
	err = s.db.QueryRow(`SELECT data FROM messages WHERE chat_jid=? AND COALESCE(json_extract(data,'$.kind'),'')!='system' ORDER BY timestamp DESC,id DESC LIMIT 1`, chat).Scan(&data)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		// Sin mensajes, la fila conserva su hora para no saltar de sitio.
		c.Last = &Last{Timestamp: c.Last.Timestamp}
	case err != nil:
		return nil, err
	default:
		if err = json.Unmarshal(data, &m); err != nil {
			return nil, err
		}
		last := &Last{ID: m.ID, Preview: PreviewMessage(m), FromMe: m.FromMe, Timestamp: m.Timestamp, Status: m.Status}
		ApplyLastMetadata(last, m, c.Kind == "group")
		c.Last = last
	}
	return &c, s.put(c)
}
