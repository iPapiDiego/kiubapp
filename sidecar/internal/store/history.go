package store

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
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
	rows, err := s.db.Query(`SELECT data FROM messages m WHERE timestamp=(SELECT MIN(timestamp) FROM messages WHERE chat_jid=m.chat_jid) ORDER BY timestamp DESC LIMIT ?`, limit)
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
	if err := db.QueryRow(`SELECT data FROM messages WHERE chat_jid=COALESCE((SELECT pn FROM chat_aliases WHERE lid=?),?) ORDER BY timestamp ASC,id ASC LIMIT 1`, chat, chat).Scan(&b); err != nil {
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

// HistoryAnchorPage recorre chats con ancla de más reciente a menos actividad.
func (s *Store) HistoryAnchorPage(limit, offset int) ([]Message, error) {
	if limit < 1 || limit > 2000 || offset < 0 {
		return nil, errors.New("invalid anchor page")
	}
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	rows, err := s.readDB.Query(`SELECT c.jid FROM chats c WHERE EXISTS(SELECT 1 FROM messages m WHERE m.chat_jid=c.jid) ORDER BY COALESCE(json_extract(c.data,'$.last.timestamp'),(SELECT MAX(timestamp) FROM messages m2 WHERE m2.chat_jid=c.jid),0) DESC, c.jid ASC LIMIT ? OFFSET ?`, limit, offset)
	if err != nil {
		return nil, err
	}
	var chats []string
	for rows.Next() {
		var jid string
		if err = rows.Scan(&jid); err != nil {
			rows.Close()
			return nil, err
		}
		chats = append(chats, jid)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	out := make([]Message, 0, len(chats))
	for _, chat := range chats {
		m, anchorErr := s.historyAnchorFrom(s.readDB, chat)
		if anchorErr != nil {
			continue
		}
		out = append(out, m)
	}
	return out, nil
}

type HistoryItem struct {
	Message Message
	// Source es el descriptor protobuf privado para media_sources, si lo hay.
	Source []byte
}

type HistoryBatchResult struct {
	Latest  map[string]Message
	Changed int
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
	insertMessage, err := tx.Prepare(`INSERT INTO messages(chat_jid,id,timestamp,client_id,data) VALUES(?,?,?,?,?)
ON CONFLICT(chat_jid,id) DO UPDATE SET
 timestamp=excluded.timestamp,
 client_id=COALESCE(NULLIF(excluded.client_id,''),messages.client_id),
 data=CASE
  WHEN json_extract(messages.data,'$.kind')='deleted' THEN json_remove(messages.data,'$.retry_payload')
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
		// La miniatura de un enlace no vuelve si el mensaje local se borró o editó.
		keep := true
		if m.Link != nil && m.Link.HasThumb {
			if err = tx.QueryRow(`SELECT COALESCE(json_extract(data,'$.link.has_thumb'),0) FROM messages WHERE chat_jid=? AND id=?`, m.ChatJID, m.ID).Scan(&keep); err != nil {
				return out, err
			}
		}
		if keep && len(items[i].Source) > 0 {
			if _, err = insertSource.Exec(m.ChatJID, m.ID, items[i].Source); err != nil {
				return out, err
			}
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
