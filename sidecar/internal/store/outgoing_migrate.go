package store

import (
	"database/sql"
	"errors"
)

const outgoingSchema = `
CREATE TABLE IF NOT EXISTS poll_votes(chat_jid TEXT NOT NULL, message_id TEXT NOT NULL, voter TEXT NOT NULL, hashes TEXT NOT NULL, ts_ms INTEGER NOT NULL, from_me INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(chat_jid,message_id,voter));
CREATE INDEX IF NOT EXISTS poll_votes_voter ON poll_votes(voter);
CREATE TABLE IF NOT EXISTS sticker_library(id TEXT PRIMARY KEY, data BLOB NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, animated INTEGER NOT NULL DEFAULT 0, saved INTEGER NOT NULL DEFAULT 0, used_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sticker_pending(chat_jid TEXT NOT NULL, message_id TEXT NOT NULL, PRIMARY KEY(chat_jid,message_id));
CREATE TRIGGER IF NOT EXISTS sticker_pending_insert AFTER INSERT ON messages
WHEN instr(CAST(NEW.data AS TEXT),'"sticker"')>0
 AND json_extract(NEW.data,'$.kind')='sticker'
 AND json_extract(NEW.data,'$.status') IN ('pending','failed')
BEGIN
 INSERT OR IGNORE INTO sticker_pending(chat_jid,message_id) VALUES(NEW.chat_jid,NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS sticker_pending_update AFTER UPDATE OF data,chat_jid,id ON messages
WHEN EXISTS(SELECT 1 FROM sticker_pending WHERE chat_jid=OLD.chat_jid AND message_id=OLD.id)
 OR (instr(CAST(NEW.data AS TEXT),'"sticker"')>0
  AND json_extract(NEW.data,'$.kind')='sticker'
  AND json_extract(NEW.data,'$.status') IN ('pending','failed'))
BEGIN
 DELETE FROM sticker_pending WHERE chat_jid=OLD.chat_jid AND message_id=OLD.id;
 INSERT OR IGNORE INTO sticker_pending(chat_jid,message_id)
 SELECT NEW.chat_jid,NEW.id
 WHERE instr(CAST(NEW.data AS TEXT),'"sticker"')>0
  AND json_extract(NEW.data,'$.kind')='sticker'
  AND json_extract(NEW.data,'$.status') IN ('pending','failed');
END;
CREATE TRIGGER IF NOT EXISTS sticker_pending_delete AFTER DELETE ON messages
BEGIN
 DELETE FROM sticker_pending WHERE chat_jid=OLD.chat_jid AND message_id=OLD.id;
END;
`

// migrateOutgoing añade las tablas de votos, biblioteca de stickers y la lista
// de envíos de sticker pendientes o fallidos sin tocar las bases anteriores:
// también funciona al abrir una 1.3.0 recién cifrada. La lista pequeña se
// rellena una sola vez desde los mensajes ya guardados y después la mantienen
// los disparadores dentro de la misma transacción que cada escritura.
func (s *Store) migrateOutgoing() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var hadTable int
	err = tx.QueryRow(`SELECT 1 FROM sqlite_schema WHERE type='table' AND name='sticker_pending'`).Scan(&hadTable)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if _, err = tx.Exec(outgoingSchema); err != nil {
		return err
	}
	var ready int
	markerErr := tx.QueryRow(`SELECT 1 FROM app_metadata WHERE key='sticker_pending_ready'`).Scan(&ready)
	if markerErr != nil && !errors.Is(markerErr, sql.ErrNoRows) {
		return markerErr
	}
	if hadTable == 0 || errors.Is(markerErr, sql.ErrNoRows) {
		if _, err = tx.Exec(`INSERT OR IGNORE INTO sticker_pending(chat_jid,message_id)
 SELECT chat_jid,id FROM messages
 WHERE json_extract(data,'$.kind')='sticker' AND json_extract(data,'$.status') IN ('pending','failed')`); err != nil {
			return err
		}
		if _, err = tx.Exec(`INSERT OR IGNORE INTO app_metadata(key,value) VALUES('sticker_pending_ready','1')`); err != nil {
			return err
		}
	}
	return tx.Commit()
}
