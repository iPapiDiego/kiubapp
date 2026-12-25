package store

import (
	"strconv"
	"time"
)

const pendingHistorySchema = `CREATE TABLE IF NOT EXISTS pending_history(id TEXT PRIMARY KEY, data BLOB NOT NULL, attempts INTEGER NOT NULL DEFAULT 0)`

// officialChatJID es el chat de avisos de WhatsApp; no es un número de teléfono.
const officialChatJID = "0@s.whatsapp.net"

// OfficialChatName es el nombre visible del chat oficial.
const OfficialChatName = "WhatsApp"

// HistoryMeta resume el avance de la carga inicial para que sobreviva a un reinicio.
type HistoryMeta struct {
	LinkedAt    int64
	LastBlockAt int64
	Percent     int
	// Idle es el tiempo conectado acumulado sin bloques nuevos.
	Idle time.Duration
}

// PendingHistory es una notificación de bloque aún sin guardar.
type PendingHistory struct {
	ID       string
	Data     []byte
	Attempts int
}

func (s *Store) migrateHistoryPending() error {
	if _, err := s.db.Exec(pendingHistorySchema); err != nil {
		return err
	}
	// Las bases anteriores guardaron el chat oficial como «+0».
	_, err := s.db.Exec(`UPDATE chats SET data=CAST(json_set(CAST(data AS TEXT),'$.name',?) AS BLOB) WHERE jid=?`, OfficialChatName, officialChatJID)
	return err
}

// HistoryMeta devuelve ceros si todavía no se ha registrado nada.
func (s *Store) HistoryMeta() HistoryMeta {
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	read := func(key string) int64 {
		var raw string
		if s.readDB.QueryRow(`SELECT value FROM app_metadata WHERE key=?`, key).Scan(&raw) != nil {
			return 0
		}
		n, _ := strconv.ParseInt(raw, 10, 64)
		return n
	}
	return HistoryMeta{
		LinkedAt:    read("history_linked_at"),
		LastBlockAt: read("history_block_at"),
		Percent:     int(read("history_full_percent")),
		Idle:        time.Duration(read("history_idle")) * time.Second,
	}
}

const upsertMeta = `INSERT INTO app_metadata(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`

func (s *Store) setMeta(key string, value int64) error {
	_, err := s.db.Exec(upsertMeta, key, strconv.FormatInt(value, 10))
	return err
}

// MarkHistoryLinked guarda cuándo se vinculó el dispositivo.
func (s *Store) MarkHistoryLinked(at time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.setMeta("history_linked_at", at.Unix()); err != nil {
		return err
	}
	return s.setMeta("history_idle", 0)
}

// MarkHistoryBlock anota la llegada de un bloque; el porcentaje nunca retrocede.
func (s *Store) MarkHistoryBlock(at time.Time, percent int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.setMeta("history_block_at", at.Unix()); err != nil {
		return err
	}
	if err := s.setMeta("history_idle", 0); err != nil {
		return err
	}
	_, err := s.db.Exec(upsertMeta+` WHERE CAST(excluded.value AS INTEGER)>CAST(app_metadata.value AS INTEGER)`, "history_full_percent", strconv.Itoa(percent))
	return err
}

// AddHistoryIdle suma tiempo conectado sin bloques nuevos.
func (s *Store) AddHistoryIdle(d time.Duration) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`INSERT INTO app_metadata(key,value) VALUES('history_idle',?) ON CONFLICT(key) DO UPDATE SET value=CAST(app_metadata.value AS INTEGER)+CAST(excluded.value AS INTEGER)`, int64(d/time.Second))
	return err
}

// PutPendingHistory persiste una notificación; repetirla no la duplica.
func (s *Store) PutPendingHistory(id string, data []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`INSERT INTO pending_history(id,data) VALUES(?,?) ON CONFLICT(id) DO NOTHING`, id, data)
	return err
}

// PendingHistory lista las notificaciones en orden de llegada.
func (s *Store) PendingHistory() ([]PendingHistory, error) {
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	rows, err := s.readDB.Query(`SELECT id,data,attempts FROM pending_history ORDER BY rowid`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PendingHistory
	for rows.Next() {
		var p PendingHistory
		if err = rows.Scan(&p.ID, &p.Data, &p.Attempts); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// RetryPendingHistory cuenta un intento antes de procesar.
func (s *Store) RetryPendingHistory(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`UPDATE pending_history SET attempts=attempts+1 WHERE id=?`, id)
	return err
}

// DeletePendingHistory quita una notificación ya guardada o irrecuperable.
func (s *Store) DeletePendingHistory(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`DELETE FROM pending_history WHERE id=?`, id)
	return err
}

// ChatTotal cuenta los chats guardados.
func (s *Store) ChatTotal() int {
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	var n int
	_ = s.readDB.QueryRow(`SELECT COUNT(*) FROM chats`).Scan(&n)
	return n
}
