package store

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"time"
)

// Message contiene solo los metadatos y el texto necesarios para la conversación.
type Message struct {
	ID         string       `json:"id"`
	ChatJID    string       `json:"chat_jid"`
	SenderJID  string       `json:"sender_jid"`
	SenderName string       `json:"sender_name"`
	FromMe     bool         `json:"from_me"`
	Timestamp  int64        `json:"timestamp"`
	Kind       string       `json:"kind"`
	Text       *string      `json:"text"`
	Caption    *string      `json:"caption"`
	Media      *Media       `json:"media"`
	Link       *LinkPreview `json:"link,omitempty"`
	Poll       *Poll        `json:"poll,omitempty"`
	Location   *Location    `json:"location,omitempty"`
	Contacts   []Contact    `json:"contacts,omitempty"`
	Quoted     *Quoted      `json:"quoted"`
	Reactions  []Reaction   `json:"reactions"`
	Status     *string      `json:"status"`
	Edited     bool         `json:"edited"`
	Starred    bool         `json:"starred"`
	// Forwarded es la puntuación de reenvío (1 o más); 0 si no llegó reenviado.
	Forwarded uint32 `json:"forwarded,omitempty"`
	// Mentions son los JID mencionados, para conservarlos al editar.
	Mentions []string `json:"mentions,omitempty"`
	// ViewOnce marca un mensaje de ver una vez: no se reenvía ni se copia.
	ViewOnce     bool   `json:"view_once,omitempty"`
	ClientID     string `json:"-"`
	RetryPayload []byte `json:"-"`
	// Direccionamiento original del chat (p. ej. LID si se guardó bajo número) y server id de canal.
	OriginalChatJID string `json:"-"`
	ServerID        int    `json:"-"`
	// PollAuthor es el JID original con el que se direccionó al autor de la encuesta.
	PollAuthor string `json:"-"`
}
type Media struct {
	MIME     string `json:"mime"`
	Size     uint64 `json:"size"`
	Duration uint32 `json:"duration_s"`
	FileName string `json:"file_name"`
	HasThumb bool   `json:"has_thumb"`
	Width    uint32 `json:"width,omitempty"`
	Height   uint32 `json:"height,omitempty"`
	// Waveform: niveles 0–100 de un audio (máximo 64), si el mensaje los trae.
	Waveform []int `json:"waveform,omitempty"`
	// HasSound marca un sticker con audio; sus claves quedan solo en media_sources.
	HasSound bool `json:"has_sound,omitempty"`
}

// MediaDimensions valida las medidas opcionales: descarta cero o valores absurdos (>20000).
func MediaDimensions(width, height uint32) (uint32, uint32) {
	if width == 0 || height == 0 || width > 20000 || height > 20000 {
		return 0, 0
	}
	return width, height
}

type Quoted struct {
	ID         string `json:"id"`
	SenderName string `json:"sender_name"`
	SenderJID  string `json:"sender_jid,omitempty"`
	// ChatJID es el grupo citado cuando la cita viene de otro chat (responder en privado).
	ChatJID   string `json:"chat_jid,omitempty"`
	Preview   string `json:"preview"`
	Kind      string `json:"kind,omitempty"`
	HasThumb  *bool  `json:"has_thumb,omitempty"`
	Available *bool  `json:"available,omitempty"`
}
type Reaction struct {
	Emoji  string `json:"emoji"`
	Count  int    `json:"count"`
	FromMe bool   `json:"from_me"`
}
type MessagePage struct {
	Messages   []Message      `json:"messages"`
	NextBefore *string        `json:"next_before"`
	Pinned     *PinnedMessage `json:"pinned"`
}
type messageCursor struct {
	Chat      string `json:"c"`
	Timestamp int64  `json:"t"`
	ID        string `json:"i"`
}

func (s *Store) migrateMessages() error {
	_, err := s.db.Exec(`CREATE TABLE IF NOT EXISTS chat_aliases(lid TEXT PRIMARY KEY, pn TEXT NOT NULL); CREATE TABLE IF NOT EXISTS messages(chat_jid TEXT NOT NULL,id TEXT NOT NULL, timestamp INTEGER NOT NULL, client_id TEXT, data BLOB NOT NULL, PRIMARY KEY(chat_jid,id)); CREATE UNIQUE INDEX IF NOT EXISTS message_client_id ON messages(client_id) WHERE client_id IS NOT NULL AND client_id != ''; CREATE INDEX IF NOT EXISTS message_order ON messages(chat_jid,timestamp DESC,id DESC); CREATE INDEX IF NOT EXISTS message_oldest ON messages(chat_jid,timestamp ASC,id ASC); CREATE INDEX IF NOT EXISTS message_gallery ON messages(timestamp DESC,id DESC,chat_jid DESC); CREATE TABLE IF NOT EXISTS media_sources(chat_jid TEXT NOT NULL,id TEXT NOT NULL,descriptor BLOB NOT NULL,PRIMARY KEY(chat_jid,id)); CREATE TABLE IF NOT EXISTS reactions(chat_jid TEXT NOT NULL,message_id TEXT NOT NULL,actor TEXT NOT NULL,emoji TEXT NOT NULL,from_me INTEGER NOT NULL,PRIMARY KEY(chat_jid,message_id,actor));`)
	return err
}

// PutMessage reemplaza ecos por su ID y conserva todo el historial por chat.
func (s *Store) PutMessage(m Message) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if m.Reactions == nil {
		m.Reactions = []Reaction{}
	}
	if m.Kind == "deleted" {
		m.Poll, m.Location, m.Contacts = nil, nil, nil
	}
	if err := s.refreshPollVotes(&m); err != nil {
		return err
	}
	b, err := marshalStoredMessage(m)
	if err != nil {
		return err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var previousPayload sql.NullString
	err = tx.QueryRow(`SELECT json_extract(data,'$.retry_payload') FROM messages WHERE chat_jid=? AND id=?`, m.ChatJID, m.ID).Scan(&previousPayload)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	var replacedChat, replacedID sql.NullString
	if m.ClientID != "" {
		if err = tx.QueryRow(`SELECT chat_jid,id FROM messages WHERE client_id=? AND (chat_jid!=? OR id!=?) LIMIT 1`, m.ClientID, m.ChatJID, m.ID).Scan(&replacedChat, &replacedID); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if _, err = tx.Exec("DELETE FROM messages WHERE client_id=? AND (chat_jid!=? OR id!=?)", m.ClientID, m.ChatJID, m.ID); err != nil {
			return err
		}
	}
	_, err = tx.Exec(`INSERT INTO messages(chat_jid,id,timestamp,client_id,data) VALUES(?,?,?,?,?) ON CONFLICT(chat_jid,id) DO UPDATE SET timestamp=excluded.timestamp,client_id=COALESCE(NULLIF(excluded.client_id,''),messages.client_id),data=CASE
 WHEN json_extract(messages.data,'$.kind')='deleted' AND COALESCE(json_extract(excluded.data,'$.kind'),'')!='deleted' THEN json_remove(messages.data,'$.retry_payload')
 WHEN json_extract(messages.data,'$.from_me') = 1 AND (
   (json_extract(messages.data,'$.status') = 'read' AND COALESCE(json_extract(excluded.data,'$.status'),'') != 'read') OR
   (json_extract(messages.data,'$.status') = 'delivered' AND COALESCE(json_extract(excluded.data,'$.status'),'') NOT IN ('delivered','read')) OR
   (json_extract(messages.data,'$.status') = 'sent' AND COALESCE(json_extract(excluded.data,'$.status'),'') NOT IN ('sent','delivered','read')) OR
   (json_extract(messages.data,'$.status') = 'failed' AND COALESCE(json_extract(excluded.data,'$.status'),'') NOT IN ('failed','delivered','read'))
 ) THEN json_set(excluded.data,'$.status',json_extract(messages.data,'$.status'))
 ELSE excluded.data END`, m.ChatJID, m.ID, m.Timestamp, m.ClientID, b)
	if err != nil {
		return err
	}
	// Retain retry data only for pending or failed messages, after resolving status.
	_, err = tx.Exec(`UPDATE messages SET data=CASE
 WHEN json_extract(data,'$.kind')='deleted' OR COALESCE(json_extract(data,'$.status'),'') NOT IN ('pending','failed') THEN json_remove(data,'$.retry_payload')
 WHEN ? IS NOT NULL THEN json_set(data,'$.retry_payload',?)
 ELSE data END WHERE chat_jid=? AND id=? AND (
 (json_type(data,'$.retry_payload') IS NOT NULL AND (json_extract(data,'$.kind')='deleted' OR COALESCE(json_extract(data,'$.status'),'') NOT IN ('pending','failed'))) OR
 (COALESCE(json_extract(data,'$.kind'),'')!='deleted' AND json_extract(data,'$.status') IN ('pending','failed') AND ? IS NOT NULL AND COALESCE(json_extract(data,'$.retry_payload'),'')!=?)
 )`, previousPayload, previousPayload, m.ChatJID, m.ID, previousPayload, previousPayload)
	if err != nil {
		return err
	}
	if replacedChat.Valid && replacedID.Valid {
		for _, q := range []string{
			`DELETE FROM media_sources WHERE chat_jid=? AND id=? AND NOT EXISTS (SELECT 1 FROM messages WHERE chat_jid=? AND id=?)`,
			`DELETE FROM reactions WHERE chat_jid=? AND message_id=? AND NOT EXISTS (SELECT 1 FROM messages WHERE chat_jid=? AND id=?)`,
			`DELETE FROM pinned_messages WHERE chat_jid=? AND message_id=? AND NOT EXISTS (SELECT 1 FROM messages WHERE chat_jid=? AND id=?)`,
			`DELETE FROM poll_votes WHERE chat_jid=? AND message_id=? AND NOT EXISTS (SELECT 1 FROM messages WHERE chat_jid=? AND id=?)`,
		} {
			if _, err = tx.Exec(q, replacedChat.String, replacedID.String, replacedChat.String, replacedID.String); err != nil {
				return err
			}
		}
	}
	if m.Kind == "deleted" {
		if _, err = tx.Exec(`DELETE FROM poll_votes WHERE chat_jid=? AND message_id=?`, m.ChatJID, m.ID); err != nil {
			return err
		}
		if _, err = tx.Exec(`DELETE FROM pending_receipts WHERE chat_jid=? AND id=?`, m.ChatJID, m.ID); err != nil {
			return err
		}
	}
	return tx.Commit()
}
func (s *Store) GetMessage(chat, id string) (Message, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.getMessage(chat, id)
}
func (s *Store) getMessage(chat, id string) (Message, error) {
	var m Message
	var b []byte
	var client sql.NullString
	err := s.db.QueryRow("SELECT data,client_id FROM messages WHERE chat_jid=? AND id=?", chat, id).Scan(&b, &client)
	if err == nil {
		err = unmarshalStoredMessage(b, &m)
		m.ClientID = client.String
		fillStickerSound(s.db, &m)
	}
	return m, err
}

// UpdateMessageStatus atomically advances an outgoing message; late receipts can resolve failures.
func (s *Store) UpdateMessageStatus(chat, id, next string) (Message, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`UPDATE messages SET data=CASE WHEN ? IN ('sent','delivered','read','played') THEN json_remove(json_set(data,'$.status',?),'$.retry_payload') ELSE json_set(data,'$.status',?) END WHERE chat_jid=? AND id=? AND json_extract(data,'$.from_me')=1 AND (
  (? = 'sent' AND COALESCE(json_extract(data,'$.status'),'pending') = 'pending') OR
  (? = 'failed' AND COALESCE(json_extract(data,'$.status'),'pending') = 'pending') OR
  (? = 'delivered' AND COALESCE(json_extract(data,'$.status'),'pending') IN ('pending','sent','failed')) OR
  (? = 'read' AND COALESCE(json_extract(data,'$.status'),'pending') IN ('pending','sent','failed','delivered'))
 )`, next, next, next, chat, id, next, next, next, next)
	if err != nil {
		return Message{}, err
	}
	_, err = s.db.Exec(`UPDATE messages SET data=json_remove(data,'$.retry_payload') WHERE chat_jid=? AND id=? AND json_type(data,'$.retry_payload') IS NOT NULL AND (json_extract(data,'$.kind')='deleted' OR json_extract(data,'$.status') IN ('sent','delivered','read','played'))`, chat, id)
	if err != nil {
		return Message{}, err
	}
	return s.getMessage(chat, id)
}
func (s *Store) FindClient(id string) (Message, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var b []byte
	var m Message
	err := s.db.QueryRow("SELECT data FROM messages WHERE client_id=?", id).Scan(&b)
	if err == nil {
		err = unmarshalStoredMessage(b, &m)
		m.ClientID = id
	}
	return m, err
}

// ListMessages pagina de más reciente a más antiguo y devuelve cada página ascendente.
func (s *Store) ListMessages(chat string, limit int, before *string) (MessagePage, error) {
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	out := MessagePage{Messages: []Message{}}
	if limit < 1 || limit > 100 {
		return out, errors.New("invalid limit")
	}
	c := messageCursor{Chat: chat, Timestamp: 1 << 62, ID: "~"}
	if before != nil {
		b, err := base64.RawURLEncoding.DecodeString(*before)
		if err != nil || json.Unmarshal(b, &c) != nil || c.Chat != chat || c.ID == "" {
			return out, errors.New("invalid cursor")
		}
	}
	rows, err := s.readDB.Query(`SELECT data FROM messages WHERE chat_jid=COALESCE((SELECT pn FROM chat_aliases WHERE lid=?),?) AND (timestamp<? OR (timestamp=? AND id<?)) ORDER BY timestamp DESC,id DESC LIMIT ?`, chat, chat, c.Timestamp, c.Timestamp, c.ID, limit+1)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	var list []Message
	for rows.Next() {
		var b []byte
		var m Message
		if err = rows.Scan(&b); err != nil {
			return out, err
		}
		if err = unmarshalStoredMessage(b, &m); err != nil {
			return out, err
		}
		list = append(list, m)
	}
	if err = rows.Err(); err != nil {
		return out, err
	}
	if err = rows.Close(); err != nil {
		return out, err
	}
	if err = s.resolveQuotes(chat, list); err != nil {
		return out, err
	}
	s.fillWaveforms(list)
	for i := range list {
		fillStickerSound(s.readDB, &list[i])
	}
	// El transporte limita cada línea; se entrega un cursor antes de excederlo.
	count, size := 0, 0
	for count < len(list) && count < limit {
		b, err := encodeForReply(&list[count])
		if err != nil {
			return out, err
		}
		if count > 0 && size+len(b) > pageBytes {
			break
		}
		size += len(b)
		count++
	}
	if count < len(list) {
		list = list[:count]
		last := list[len(list)-1]
		b, _ := json.Marshal(messageCursor{chat, last.Timestamp, last.ID})
		v := base64.RawURLEncoding.EncodeToString(b)
		out.NextBefore = &v
	}
	for i := len(list) - 1; i >= 0; i-- {
		out.Messages = append(out.Messages, list[i])
	}
	if before == nil {
		if pinned, err := pinnedFrom(s.readDB, chat, time.Now()); err != nil {
			return out, err
		} else {
			out.Pinned = pinned
		}
	}
	return out, nil
}
