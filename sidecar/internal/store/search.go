package store

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
)

type SearchResult struct {
	ID         string `json:"id"`
	SenderJID  string `json:"sender_jid"`
	SenderName string `json:"sender_name"`
	Timestamp  int64  `json:"timestamp"`
	FromMe     bool   `json:"from_me"`
	Kind       string `json:"kind"`
	Snippet    string `json:"snippet"`
}

type SearchPage struct {
	Results    []SearchResult `json:"results"`
	NextCursor *string        `json:"next_cursor"`
}

func foldSearch(text string) string {
	return strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Mn, r) {
			return -1
		}
		return r
	}, norm.NFD.String(cases.Fold().String(text)))
}

// searchableTexts reúne los textos por los que se puede encontrar un mensaje:
// texto, pie y, en los tipos nuevos, la pregunta, el lugar o el contacto; sin
// datos queda la etiqueta visible de siempre.
func searchableTexts(m *Message) []string {
	var texts []string
	if m.Text != nil {
		texts = append(texts, *m.Text)
	}
	if m.Caption != nil {
		texts = append(texts, *m.Caption)
	}
	switch m.Kind {
	case "poll":
		question := ""
		if m.Poll != nil {
			question = m.Poll.Question
		}
		if strings.TrimSpace(question) == "" {
			question = KindLabel("poll")
		}
		texts = append(texts, question)
	case "location":
		name := ""
		if m.Location != nil {
			name = m.Location.Name
		}
		if strings.TrimSpace(name) == "" {
			name = KindLabel("location")
		}
		texts = append(texts, name)
	case "contact":
		added := false
		for _, card := range m.Contacts {
			if strings.TrimSpace(card.Name) != "" {
				texts = append(texts, card.Name)
				added = true
			}
		}
		if !added {
			texts = append(texts, KindLabel("contact"))
		}
	}
	return texts
}

// SearchMessages searches only locally retained, non-deleted messages of one chat.
func (s *Store) SearchMessages(chat, query string, limit int, cursor *string) (SearchPage, error) {
	out := SearchPage{Results: []SearchResult{}}
	query = strings.TrimSpace(query)
	if utf8.RuneCountInString(query) < 2 || utf8.RuneCountInString(query) > 100 || limit < 1 || limit > 100 {
		return out, errors.New("invalid search arguments")
	}
	c := messageCursor{Chat: chat, Timestamp: 1 << 62, ID: "~"}
	if cursor != nil {
		b, err := base64.RawURLEncoding.DecodeString(*cursor)
		if err != nil || json.Unmarshal(b, &c) != nil || c.Chat != chat || c.ID == "" {
			return out, errors.New("invalid cursor")
		}
	}
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	rows, err := s.readDB.Query(`SELECT data FROM messages WHERE chat_jid=COALESCE((SELECT pn FROM chat_aliases WHERE lid=?),?) AND (timestamp<? OR (timestamp=? AND id<?)) ORDER BY timestamp DESC,id DESC`, chat, chat, c.Timestamp, c.Timestamp, c.ID)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	needle := foldSearch(query)
	var last Message
	for rows.Next() {
		var b []byte
		var m Message
		if err := rows.Scan(&b); err != nil {
			return out, err
		}
		if err := json.Unmarshal(b, &m); err != nil {
			return out, err
		}
		m.Clamp()
		if m.Kind == "deleted" || m.Kind == "system" || m.Kind == "waiting" {
			continue
		}
		var text string
		for _, candidate := range searchableTexts(&m) {
			if strings.Contains(foldSearch(candidate), needle) {
				text = candidate
				break
			}
		}
		if text == "" {
			continue
		}
		if len(out.Results) == limit {
			b, _ := json.Marshal(messageCursor{chat, last.Timestamp, last.ID})
			encoded := base64.RawURLEncoding.EncodeToString(b)
			out.NextCursor = &encoded
			break
		}
		out.Results = append(out.Results, SearchResult{m.ID, m.SenderJID, m.SenderName, m.Timestamp, m.FromMe, m.Kind, searchSnippet(text, needle)})
		last = m
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	return out, nil
}

// MessagesAround loads a bounded page containing the requested stored message.
func (s *Store) MessagesAround(chat, id string, limit int) (MessagePage, error) {
	if id == "" || limit < 1 || limit > 100 {
		return MessagePage{}, errors.New("invalid around arguments")
	}
	s.readMu.RLock()
	var targetTimestamp int64
	err := s.readDB.QueryRow(`SELECT timestamp FROM messages WHERE chat_jid=COALESCE((SELECT pn FROM chat_aliases WHERE lid=?),?) AND id=?`, chat, chat, id).Scan(&targetTimestamp)
	if err != nil {
		s.readMu.RUnlock()
		return MessagePage{}, err
	}
	var timestamp int64
	var boundaryID string
	err = s.readDB.QueryRow(`SELECT timestamp,id FROM messages WHERE chat_jid=COALESCE((SELECT pn FROM chat_aliases WHERE lid=?),?) AND (timestamp>? OR (timestamp=? AND id>?)) ORDER BY timestamp ASC,id ASC LIMIT 1 OFFSET ?`, chat, chat, targetTimestamp, targetTimestamp, id, limit/2).Scan(&timestamp, &boundaryID)
	s.readMu.RUnlock()
	var before *string
	if err == nil {
		b, marshalErr := json.Marshal(messageCursor{chat, timestamp, boundaryID})
		if marshalErr != nil {
			return MessagePage{}, marshalErr
		}
		encoded := base64.RawURLEncoding.EncodeToString(b)
		before = &encoded
	} else if !errors.Is(err, sql.ErrNoRows) {
		return MessagePage{}, err
	}
	page, err := s.ListMessages(chat, limit, before)
	if err != nil {
		return page, err
	}
	for _, message := range page.Messages {
		if message.ID == id {
			return page, nil
		}
	}
	// Very large messages can make the transport byte limit truncate a page
	// before it reaches the target. Start at the target in that case.
	b, err := json.Marshal(messageCursor{chat, targetTimestamp, id + "\x00"})
	if err != nil {
		return MessagePage{}, err
	}
	encoded := base64.RawURLEncoding.EncodeToString(b)
	return s.ListMessages(chat, limit, &encoded)
}
