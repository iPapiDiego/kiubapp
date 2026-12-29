package store

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
	"strings"
)

// SaveMedia guarda el descriptor privado que whatsmeow necesita para descargar.
func (s *Store) SaveMedia(chat, id string, m *waE2E.Message) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, err := proto.Marshal(m)
	if err != nil {
		return err
	}
	_, err = s.db.Exec(`INSERT INTO media_sources(chat_jid,id,descriptor) VALUES(?,?,?) ON CONFLICT(chat_jid,id) DO UPDATE SET descriptor=excluded.descriptor`, chat, id, b)
	return err
}
func (s *Store) Media(chat, id string) (*waE2E.Message, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var b []byte
	if err := s.db.QueryRow(`SELECT descriptor FROM media_sources WHERE chat_jid=? AND id=?`, chat, id).Scan(&b); err != nil {
		return nil, err
	}
	m := &waE2E.Message{}
	if err := proto.Unmarshal(b, m); err != nil {
		return nil, err
	}
	return m, nil
}

type GalleryItem struct {
	Message Message `json:"message"`
}
type GalleryPage struct {
	Items      []GalleryItem `json:"items"`
	NextBefore *string       `json:"next_before"`
}
type galleryCursor struct {
	Timestamp int64  `json:"t"`
	ID        string `json:"i"`
	Chat      string `json:"c"`
	Filter    string `json:"f"`
}

// Gallery pagina por fecha, ID y chat; el cursor está ligado al filtro.
func (s *Store) Gallery(kinds []string, chat *string, starred bool, limit int, before *string) (GalleryPage, error) {
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	out := GalleryPage{Items: []GalleryItem{}}
	if limit < 1 || limit > 100 {
		return out, errors.New("invalid limit")
	}
	filterBytes, _ := json.Marshal(struct {
		Kinds   []string
		Chat    *string
		Starred bool
	}{kinds, chat, starred})
	filter := string(filterBytes)
	cur := galleryCursor{Timestamp: 1 << 62, ID: "~", Chat: "~", Filter: filter}
	if before != nil {
		b, e := base64.RawURLEncoding.DecodeString(*before)
		if e != nil || json.Unmarshal(b, &cur) != nil || cur.Filter != filter || cur.ID == "" {
			return out, errors.New("invalid cursor")
		}
	}
	query := `SELECT data FROM messages WHERE (timestamp<? OR (timestamp=? AND id<?) OR (timestamp=? AND id=? AND chat_jid<?))`
	args := []any{cur.Timestamp, cur.Timestamp, cur.ID, cur.Timestamp, cur.ID, cur.Chat}
	if chat != nil {
		query += ` AND chat_jid=?`
		args = append(args, *chat)
	}
	if starred {
		query += ` AND json_extract(data,'$.starred')=1`
	} else if len(kinds) == 0 {
		return out, nil
	} else {
		query += ` AND json_extract(data,'$.kind') IN (` + strings.TrimRight(strings.Repeat("?,", len(kinds)), ",") + `)`
		for _, kind := range kinds {
			args = append(args, kind)
		}
	}
	query += ` ORDER BY timestamp DESC,id DESC,chat_jid DESC`
	rows, err := s.readDB.Query(query, args...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	size := 0
	for rows.Next() {
		var b []byte
		var m Message
		if err = rows.Scan(&b); err != nil {
			return out, err
		}
		if err = json.Unmarshal(b, &m); err != nil {
			return out, err
		}
		m.Clamp()
		if m.Kind == "system" || m.Kind == "waiting" || chat != nil && m.ChatJID != *chat || starred && !m.Starred {
			continue
		}
		if !starred {
			found := false
			for _, kind := range kinds {
				if kind == m.Kind {
					found = true
					break
				}
			}
			if !found {
				continue
			}
		}
		if _, e := encodeForReply(&m); e != nil {
			return out, e
		}
		item := GalleryItem{m}
		encoded, e := json.Marshal(item)
		if e != nil {
			return out, e
		}
		if len(out.Items) > 0 && (len(out.Items) >= limit || size+len(encoded) > pageBytes) {
			last := out.Items[len(out.Items)-1].Message
			b, _ := json.Marshal(galleryCursor{last.Timestamp, last.ID, last.ChatJID, filter})
			v := base64.RawURLEncoding.EncodeToString(b)
			out.NextBefore = &v
			break
		}
		size += len(encoded)
		out.Items = append(out.Items, item)
	}
	return out, rows.Err()
}

func (s *Store) DeleteMedia(chat, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`DELETE FROM media_sources WHERE chat_jid=? AND id=?`, chat, id)
	return err
}
