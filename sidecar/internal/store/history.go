package store

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"time"
)

// HistoryState solo se marca completo al recibir la señal final de FULL.
func (s *Store) HistoryState() string {
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	var v string
	if s.readDB.QueryRow(`SELECT value FROM app_metadata WHERE key='history'`).Scan(&v) != nil {
		return "missing"
	}
	if v != "complete" && v != "partial" {
		return "missing"
	}
	return v
}
func (s *Store) SetHistoryState(value string) error {
	if value != "partial" && value != "complete" {
		return errors.New("invalid history state")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`INSERT INTO app_metadata(key,value) VALUES('history',?) ON CONFLICT(key) DO UPDATE SET value=CASE WHEN app_metadata.value='complete' THEN 'complete' ELSE excluded.value END`, value)
	return err
}

// HistoryAnchors devuelve un mensaje antiguo por chat, sin inventar anclas.
func (s *Store) HistoryAnchors(limit int) ([]Message, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.historyAnchors(limit)
}

func (s *Store) historyAnchors(limit int) ([]Message, error) {
	rows, err := s.db.Query(`SELECT data FROM messages m WHERE COALESCE(json_extract(m.data,'$.kind'),'') NOT IN ('system','waiting') AND timestamp=(SELECT MIN(timestamp) FROM messages WHERE chat_jid=m.chat_jid AND COALESCE(json_extract(data,'$.kind'),'') NOT IN ('system','waiting')) ORDER BY timestamp DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Message{}
	seen := map[string]bool{}
	for rows.Next() {
		var b []byte
		var m Message
		if err = rows.Scan(&b); err != nil {
			return nil, err
		}
		if err = unmarshalStoredMessage(b, &m); err != nil {
			return nil, err
		}
		if !seen[m.ChatJID] && m.ID != "" && m.Timestamp > 0 {
			seen[m.ChatJID] = true
			out = append(out, m)
		}
	}
	return out, rows.Err()
}

// OlderPage pagina estrictamente anterior al mensaje ancla.
func (s *Store) OlderPage(chat string, anchor Message, limit int) (MessagePage, error) {
	b, err := json.Marshal(messageCursor{Chat: chat, Timestamp: anchor.Timestamp, ID: anchor.ID})
	if err != nil {
		return MessagePage{}, err
	}
	cursor := base64.RawURLEncoding.EncodeToString(b)
	return s.ListMessages(chat, limit, &cursor)
}

// HistoryAnchor devuelve el mensaje más antiguo guardado de un chat.
func (s *Store) HistoryAnchor(chat string) (Message, error) {
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	return s.historyAnchorFrom(s.readDB, chat)
}

func (s *Store) historyAnchorFrom(db *sql.DB, chat string) (Message, error) {
	var b []byte
	var m Message
	if err := db.QueryRow(`SELECT data FROM messages WHERE chat_jid=COALESCE((SELECT pn FROM chat_aliases WHERE lid=?),?) AND COALESCE(json_extract(data,'$.kind'),'') NOT IN ('system','waiting') ORDER BY timestamp ASC,id ASC LIMIT 1`, chat, chat).Scan(&b); err != nil {
		return m, err
	}
	if err := unmarshalStoredMessage(b, &m); err != nil {
		return m, err
	}
	if m.ChatJID == "" {
		m.ChatJID = chat
	}
	return m, nil
}

type HistoryItem struct {
	// Control valida y aplica pendientes al insertar la fila.
	Control *IncomingOptions
	// EditTime ordena ediciones del historial por milisegundos del evento.
	EditTime int64
	Message  Message
	// Source es el descriptor protobuf privado para media_sources, si lo hay.
	Source []byte
}

type HistoryBatchResult struct {
	Latest     map[string]Message
	Changed    int
	Suppressed int
	Resolved   []Message
}

// PutHistoryBatch guarda un bloque de historial en una sola transacción y
// conserva estado local más nuevo (borrados, ediciones, reacciones, estados y estrellas).
func (s *Store) PutHistoryBatch(items []HistoryItem) (HistoryBatchResult, error) {
	out := HistoryBatchResult{Latest: map[string]Message{}}
	if len(items) == 0 {
		return out, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	var latestNow int64
	for _, item := range items {
		if item.Control != nil && item.Control.Now.Unix() > latestNow {
			latestNow = item.Control.Now.Unix()
		}
	}
	if latestNow > 0 {
		if _, err = tx.Exec(`DELETE FROM pending_controls WHERE received_at<?`, latestNow-int64((30*24*time.Hour).Seconds())); err != nil {
			return out, err
		}
	}
	insertMessage, err := tx.Prepare(`INSERT INTO messages(chat_jid,id,timestamp,client_id,data) VALUES(?,?,?,?,?)
ON CONFLICT(chat_jid,id) DO UPDATE SET
 timestamp=CASE
  WHEN json_extract(messages.data,'$.kind')='deleted' THEN messages.timestamp
  WHEN json_extract(excluded.data,'$.kind')='deleted' THEN excluded.timestamp
   WHEN json_extract(messages.data,'$.edited')=1 AND COALESCE(json_extract(excluded.data,'$.edited'),0)!=1 THEN messages.timestamp
  WHEN COALESCE(json_extract(messages.data,'$.status'),'') IN ('pending','failed') THEN messages.timestamp
  ELSE excluded.timestamp END,
 client_id=COALESCE(NULLIF(excluded.client_id,''),messages.client_id),
 data=CASE
  WHEN json_extract(messages.data,'$.kind')='deleted' THEN json_remove(messages.data,'$.retry_payload')
  WHEN json_extract(excluded.data,'$.kind')='deleted' THEN excluded.data
  WHEN json_extract(messages.data,'$.edited')=1 AND COALESCE(json_extract(excluded.data,'$.edited'),0)!=1 THEN messages.data
  WHEN COALESCE(json_extract(messages.data,'$.status'),'') IN ('pending','failed') THEN messages.data
  WHEN json_extract(messages.data,'$.from_me')=1 AND (
    (json_extract(messages.data,'$.status')='read' AND COALESCE(json_extract(excluded.data,'$.status'),'')!='read') OR
    (json_extract(messages.data,'$.status')='delivered' AND COALESCE(json_extract(excluded.data,'$.status'),'') NOT IN ('delivered','read')) OR
    (json_extract(messages.data,'$.status')='sent' AND COALESCE(json_extract(excluded.data,'$.status'),'') NOT IN ('sent','delivered','read')) OR
    (json_extract(messages.data,'$.status')='failed' AND COALESCE(json_extract(excluded.data,'$.status'),'') NOT IN ('failed','delivered','read'))
  ) THEN json_set(excluded.data,'$.status',json_extract(messages.data,'$.status'),
    '$.reactions',json(CASE WHEN json_array_length(COALESCE(json_extract(messages.data,'$.reactions'),'[]'))>0 THEN json_extract(messages.data,'$.reactions') ELSE COALESCE(json_extract(excluded.data,'$.reactions'),'[]') END),
    '$.starred',json(CASE WHEN json_extract(messages.data,'$.starred')=1 OR COALESCE(json_extract(excluded.data,'$.starred'),0)=1 THEN 'true' ELSE 'false' END))
  ELSE json_set(excluded.data,
    '$.reactions',json(CASE WHEN json_array_length(COALESCE(json_extract(messages.data,'$.reactions'),'[]'))>0 AND json_array_length(COALESCE(json_extract(excluded.data,'$.reactions'),'[]'))=0 THEN json_extract(messages.data,'$.reactions') ELSE COALESCE(json_extract(excluded.data,'$.reactions'),'[]') END),
    '$.starred',json(CASE WHEN json_extract(messages.data,'$.starred')=1 OR COALESCE(json_extract(excluded.data,'$.starred'),0)=1 THEN 'true' ELSE 'false' END))
 END`)
	if err != nil {
		return out, err
	}
	defer insertMessage.Close()
	insertSource, err := tx.Prepare(`INSERT INTO media_sources(chat_jid,id,descriptor) VALUES(?,?,?) ON CONFLICT(chat_jid,id) DO NOTHING`)
	if err != nil {
		return out, err
	}
	defer insertSource.Close()
	for i := range items {
		m := items[i].Message
		if m.ChatJID == "" || m.ID == "" {
			continue
		}
		var oldKind string
		err = tx.QueryRow(`SELECT COALESCE(json_extract(data,'$.kind'),'') FROM messages WHERE chat_jid=? AND id=?`, m.ChatJID, m.ID).Scan(&oldKind)
		if err != nil && err != sql.ErrNoRows {
			return out, err
		}
		var before int64
		err = tx.QueryRow(`SELECT before_ts FROM cleared_chats WHERE chat_jid=?`, m.ChatJID).Scan(&before)
		if err != nil && err != sql.ErrNoRows {
			return out, err
		}
		if err == nil && m.Timestamp <= before && !m.Starred {
			continue
		}
		if items[i].EditTime > 0 {
			var version int64
			err = tx.QueryRow(`SELECT event_time FROM edit_versions WHERE chat_jid=? AND message_id=?`, m.ChatJID, m.ID).Scan(&version)
			if err != nil && err != sql.ErrNoRows {
				return out, err
			}
			if err == nil && version > items[i].EditTime {
				continue
			}
			if _, err = tx.Exec(`INSERT INTO edit_versions(chat_jid,message_id,event_time) VALUES(?,?,?) ON CONFLICT(chat_jid,message_id) DO UPDATE SET event_time=MAX(event_time,excluded.event_time)`, m.ChatJID, m.ID, items[i].EditTime); err != nil {
				return out, err
			}
		}
		source := items[i].Source
		changed, applyErr := applyPendingTx(tx, &m, items[i].Control, &source)
		if applyErr != nil {
			return out, applyErr
		}
		if changed && m.Kind == "deleted" && !m.FromMe {
			out.Suppressed++
		}
		if changed && m.Media == nil {
			if _, err = tx.Exec(`DELETE FROM media_sources WHERE chat_jid=? AND id=?`, m.ChatJID, m.ID); err != nil {
				return out, err
			}
		}
		if m.Kind == "poll" && m.Poll != nil {
			if err = recomputePollTx(tx, m.ChatJID, m.ID, m.Poll); err != nil {
				return out, err
			}
		}
		b, err := marshalStoredMessage(m)
		if err != nil {
			return out, err
		}
		inserted, err := insertMessage.Exec(m.ChatJID, m.ID, m.Timestamp, m.ClientID, b)
		if err != nil {
			return out, err
		}
		// Borrado «para mí»: el disparador lo descarta y no cuenta como último.
		if n, err := inserted.RowsAffected(); err != nil || n == 0 {
			if err != nil {
				return out, err
			}
			continue
		}
		var storedData []byte
		var clientID string
		if err = tx.QueryRow(`SELECT data, COALESCE(client_id,'') FROM messages WHERE chat_jid=? AND id=?`, m.ChatJID, m.ID).Scan(&storedData, &clientID); err != nil {
			return out, err
		}
		if err = unmarshalStoredMessage(storedData, &m); err != nil {
			return out, err
		}
		m.ClientID = clientID
		if m.Kind == "deleted" {
			for _, q := range []string{`DELETE FROM pending_receipts WHERE chat_jid=? AND id=?`, `DELETE FROM media_sources WHERE chat_jid=? AND id=?`, `DELETE FROM reactions WHERE chat_jid=? AND message_id=?`, `DELETE FROM pinned_messages WHERE chat_jid=? AND message_id=?`, `DELETE FROM poll_votes WHERE chat_jid=? AND message_id=?`} {
				if _, err = tx.Exec(q, m.ChatJID, m.ID); err != nil {
					return out, err
				}
			}
		}
		// La miniatura de un enlace no vuelve si el mensaje local se borró o editó.
		keep := true
		if m.Link != nil && m.Link.HasThumb {
			if err = tx.QueryRow(`SELECT COALESCE(json_extract(data,'$.link.has_thumb'),0) FROM messages WHERE chat_jid=? AND id=?`, m.ChatJID, m.ID).Scan(&keep); err != nil {
				return out, err
			}
		}
		if keep && m.Kind != "deleted" && len(source) > 0 {
			if _, err = insertSource.Exec(m.ChatJID, m.ID, source); err != nil {
				return out, err
			}
		}
		if oldKind == "waiting" && m.Kind != "waiting" {
			out.Resolved = append(out.Resolved, m)
		}
		prev, ok := out.Latest[m.ChatJID]
		if !ok || m.Timestamp > prev.Timestamp || (m.Timestamp == prev.Timestamp && m.ID > prev.ID) {
			out.Latest[m.ChatJID] = m
		}
		out.Changed++
	}
	if err = tx.Commit(); err != nil {
		return out, err
	}
	return out, nil
}

var _ = sql.ErrNoRows
