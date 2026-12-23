package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

// Las llamadas viven en su propia tabla: nunca son mensajes, así que no entran
// en la búsqueda, los no leídos, los recibos ni las anclas del historial.

// MaxChatCalls limita las llamadas que se muestran dentro de una conversación.
const MaxChatCalls = 200

// millisFloor distingue milisegundos de segundos Unix: el proto no fija la unidad.
const millisFloor = int64(100_000_000_000)

// ChatCall resume la llamada más reciente de un chat; se deriva al leer y no se guarda.
type ChatCall struct {
	Direction string `json:"direction"`
	Kind      string `json:"kind"`
	Timestamp int64  `json:"timestamp"`
	Duration  *int64 `json:"duration_s"`
}

// CallSeconds normaliza la hora y la duración de un registro a segundos.
func CallSeconds(start int64, duration *int64) (int64, *int64) {
	if start < millisFloor {
		return start, duration
	}
	if duration != nil {
		v := *duration / 1000
		duration = &v
	}
	return start / 1000, duration
}

func (s *Store) migrateCalls() error {
	if _, err := s.db.Exec(`ALTER TABLE calls ADD COLUMN logged INTEGER NOT NULL DEFAULT 0`); err != nil && !strings.Contains(err.Error(), "duplicate column") {
		return err
	}
	if _, err := s.db.Exec(`CREATE INDEX IF NOT EXISTS calls_chat_ts ON calls(chat_jid,ts DESC,id DESC)`); err != nil {
		return err
	}
	if _, err := s.db.Exec(`UPDATE calls SET ts=ts/1000,data=json_set(CAST(data AS TEXT),'$.timestamp',ts/1000,'$.duration_s',json_extract(CAST(data AS TEXT),'$.duration_s')/1000) WHERE ts>=?`, millisFloor); err != nil {
		return err
	}
	return nil
}

// PutOffer guarda una oferta sin pisar nada: un registro completo o una oferta
// anterior de la misma llamada mandan. Devuelve true si la llamada era nueva.
func (s *Store) PutOffer(c Call) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c.Name = ClipRunes(c.Name, MaxNameRunes)
	b, err := json.Marshal(c)
	if err != nil {
		return false, err
	}
	res, err := s.db.Exec(`INSERT OR IGNORE INTO calls(id,ts,data,caller,chat_jid) VALUES(?,?,?,?,?)`, c.ID, c.Timestamp, b, c.CallerJID, c.ChatJID)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	if err != nil || n > 0 {
		return n > 0, err
	}
	// Un registro sin autor aprende el de la oferta para poder rechazarla.
	_, err = s.db.Exec(`UPDATE calls SET caller=? WHERE id=? AND caller=''`, c.CallerJID, c.ID)
	return false, err
}

// PutCall guarda el registro completo de una llamada, que manda sobre la oferta.
func (s *Store) PutCall(c Call) error {
	_, err := s.LogCall(c)
	return err
}

// LogCall es PutCall e informa además de si cambió lo guardado.
func (s *Store) LogCall(c Call) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c.Name = ClipRunes(c.Name, MaxNameRunes)
	var old []byte
	err := s.db.QueryRow(`SELECT data FROM calls WHERE id=? AND logged=1`, c.ID).Scan(&old)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return false, err
	}
	b, err := json.Marshal(c)
	if err != nil {
		return false, err
	}
	if string(old) == string(b) {
		return false, nil
	}
	_, err = s.db.Exec(`INSERT INTO calls(id,ts,data,caller,chat_jid,logged) VALUES(?,?,?,?,?,1) ON CONFLICT(id) DO UPDATE SET ts=excluded.ts,data=excluded.data,caller=CASE WHEN excluded.caller='' THEN calls.caller ELSE excluded.caller END,chat_jid=excluded.chat_jid,logged=1`, c.ID, c.Timestamp, b, c.CallerJID, c.ChatJID)
	return err == nil, err
}

// MarkAnswered deja de dar por perdida una llamada contestada o rechazada en
// otro dispositivo, salvo que ya haya llegado su registro completo.
func (s *Store) MarkAnswered(id string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(`UPDATE calls SET data=json_set(CAST(data AS TEXT),'$.direction','in') WHERE id=? AND logged=0 AND json_extract(CAST(data AS TEXT),'$.direction')='missed'`, id)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

// ChatCalls devuelve las llamadas más recientes de un chat, de nueva a antigua.
func (s *Store) ChatCalls(chat string) ([]Call, error) {
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	rows, err := s.readDB.Query(`SELECT data FROM calls WHERE chat_jid=COALESCE((SELECT pn FROM chat_aliases WHERE lid=?),?) ORDER BY ts DESC,id DESC LIMIT ?`, chat, chat, MaxChatCalls)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Call{}
	for rows.Next() {
		var b []byte
		var c Call
		if err = rows.Scan(&b); err != nil {
			return nil, err
		}
		if err = json.Unmarshal(b, &c); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

const lastCallSQL = `SELECT data FROM calls WHERE chat_jid=? ORDER BY ts DESC,id DESC LIMIT 1`

func chatCall(data []byte) *ChatCall {
	var c ChatCall
	if len(data) == 0 || json.Unmarshal(data, &c) != nil || c.Timestamp <= 0 {
		return nil
	}
	return &c
}

func messageStamp(c Chat) int64 {
	if c.Last != nil {
		return c.Last.Timestamp
	}
	return 0
}

// stamp ordena la lista por lo último que pasó: mensaje o llamada.
func stamp(c Chat) int64 {
	if c.Call != nil {
		return max(messageStamp(c), c.Call.Timestamp)
	}
	return messageStamp(c)
}
