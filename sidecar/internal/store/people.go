package store

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
)

// CommonGroup es un grupo donde una persona ha escrito, según el historial local.
type CommonGroup struct {
	JID  string `json:"jid"`
	Name string `json:"name"`
}

// MaxCommonGroups acota la lista de grupos en común.
const MaxCommonGroups = 100

func placeholders(n int) string { return strings.TrimSuffix(strings.Repeat("?,", n), ",") }

func anyOf(values []string) []any {
	out := make([]any, len(values))
	for i, v := range values {
		out[i] = v
	}
	return out
}

// SenderGroups lista los grupos con mensajes locales de alguno de los identificadores.
func (s *Store) SenderGroups(senders []string) ([]CommonGroup, error) {
	out := []CommonGroup{}
	if len(senders) == 0 {
		return out, nil
	}
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	rows, err := s.readDB.Query(`SELECT data FROM chats WHERE jid IN (SELECT DISTINCT chat_jid FROM messages WHERE chat_jid LIKE '%@g.us' AND json_extract(data,'$.sender_jid') IN (`+placeholders(len(senders))+`)) LIMIT ?`, append(anyOf(senders), MaxCommonGroups)...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var raw []byte
		var chat Chat
		if err := rows.Scan(&raw); err != nil {
			return out, err
		}
		if json.Unmarshal(raw, &chat) != nil || chat.IsCommunity {
			continue
		}
		out = append(out, CommonGroup{JID: chat.JID, Name: FirstValidName(chat.Name, fallbackGroup)})
	}
	return out, rows.Err()
}

// MessagesBySender pagina, del más reciente al más antiguo, los mensajes de una persona en un chat.
func (s *Store) MessagesBySender(chat string, senders []string, limit int, cursor *string) (SearchPage, error) {
	out := SearchPage{Results: []SearchResult{}}
	if len(senders) == 0 || limit < 1 || limit > 100 {
		return out, errors.New("invalid sender arguments")
	}
	c := messageCursor{Chat: chat, Timestamp: 1 << 62, ID: "~"}
	if cursor != nil {
		b, err := base64.RawURLEncoding.DecodeString(*cursor)
		if err != nil || json.Unmarshal(b, &c) != nil || c.Chat != chat || c.ID == "" {
			return out, errors.New("invalid cursor")
		}
	}
	args := append([]any{chat, chat, c.Timestamp, c.Timestamp, c.ID}, anyOf(senders)...)
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	rows, err := s.readDB.Query(`SELECT data FROM messages WHERE chat_jid=COALESCE((SELECT pn FROM chat_aliases WHERE lid=?),?) AND (timestamp<? OR (timestamp=? AND id<?)) AND json_extract(data,'$.sender_jid') IN (`+placeholders(len(senders))+`) AND json_extract(data,'$.kind')!='deleted' ORDER BY timestamp DESC,id DESC LIMIT ?`, append(args, limit+1)...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	var last Message
	for rows.Next() {
		var raw []byte
		var m Message
		if err := rows.Scan(&raw); err != nil {
			return out, err
		}
		if err := json.Unmarshal(raw, &m); err != nil {
			return out, err
		}
		m.Clamp()
		if len(out.Results) == limit {
			b, _ := json.Marshal(messageCursor{chat, last.Timestamp, last.ID})
			next := base64.RawURLEncoding.EncodeToString(b)
			out.NextCursor = &next
			break
		}
		out.Results = append(out.Results, SearchResult{m.ID, m.SenderJID, m.SenderName, m.Timestamp, m.FromMe, m.Kind, ClipRunes(PreviewMessage(m), 120)})
		last = m
	}
	return out, rows.Err()
}
