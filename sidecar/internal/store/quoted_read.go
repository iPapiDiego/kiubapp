package store

import (
	"encoding/json"
	"strings"
)

// ResolveQuote enriches a quote from a stored original without changing the database.
func ResolveQuote(q *Quoted, original *Message) {
	if q == nil {
		return
	}
	if original == nil || original.Kind == "deleted" {
		if strings.TrimSpace(q.Preview) == "" {
			available := false
			q.Available = &available
			q.Preview = "Mensaje no disponible"
		}
		return
	}
	wasUnavailable := q.Available != nil && !*q.Available
	available := true
	q.Available = &available
	q.Kind = original.Kind
	hasThumb := original.Media != nil && original.Media.HasThumb
	q.HasThumb = &hasThumb
	if strings.TrimSpace(q.Preview) == "" || wasUnavailable {
		q.Preview = PreviewMessage(*original)
	}
}

// resolveQuotes fetches all referenced originals in one query per page.
func (s *Store) resolveQuotes(chat string, messages []Message) error {
	ids := make(map[string]struct{})
	for _, m := range messages {
		if m.Quoted != nil && m.Quoted.ID != "" {
			ids[m.Quoted.ID] = struct{}{}
		}
	}
	if len(ids) == 0 {
		return nil
	}
	args := make([]any, 0, len(ids)+2)
	args = append(args, chat, chat)
	placeholders := make([]string, 0, len(ids))
	for id := range ids {
		placeholders = append(placeholders, "?")
		args = append(args, id)
	}
	rows, err := s.readDB.Query(`SELECT data FROM messages WHERE chat_jid=COALESCE((SELECT pn FROM chat_aliases WHERE lid=?),?) AND id IN (`+strings.Join(placeholders, ",")+`)`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	originals := make(map[string]Message, len(ids))
	for rows.Next() {
		var data []byte
		var original Message
		if err := rows.Scan(&data); err != nil {
			return err
		}
		if err := json.Unmarshal(data, &original); err != nil {
			return err
		}
		originals[original.ID] = original
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for i := range messages {
		q := messages[i].Quoted
		if q == nil {
			continue
		}
		if original, ok := originals[q.ID]; ok {
			ResolveQuote(q, &original)
		} else {
			ResolveQuote(q, nil)
		}
	}
	return nil
}
