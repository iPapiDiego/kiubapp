package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"unicode/utf16"
	"unicode/utf8"
)

// DraftMention describes a mention using UTF-16 offsets in the displayed text.
type DraftMention struct {
	Start int    `json:"start"`
	End   int    `json:"end"`
	Label string `json:"label"`
	JID   string `json:"jid"`
}

// Draft is private per-chat compose state, including display mentions.
type Draft struct {
	ChatJID  string         `json:"chat_jid"`
	Text     string         `json:"text"`
	Mentions []DraftMention `json:"mentions"`
}

const draftSchema = `CREATE TABLE IF NOT EXISTS drafts (sequence INTEGER PRIMARY KEY AUTOINCREMENT, chat_jid TEXT NOT NULL UNIQUE, data BLOB NOT NULL);`

// PutDraft atomically replaces a draft and evicts the least recently saved one.
func (s *Store) PutDraft(d Draft) error {
	if d.ChatJID == "" || len(d.ChatJID) > 512 || !utf8.ValidString(d.Text) || utf8.RuneCountInString(d.Text) > 65536 || len(d.Mentions) > 50 {
		return errors.New("invalid draft")
	}
	if d.Text == "" {
		return s.DeleteDraft(d.ChatJID)
	}
	units := utf16.Encode([]rune(d.Text))
	for _, m := range d.Mentions {
		if m.Start < 0 || m.End <= m.Start || m.End > len(units) || len(m.Label) > 1024 || len(m.JID) == 0 || len(m.JID) > 512 || !slices.Equal(units[m.Start:m.End], utf16.Encode([]rune(m.Label))) {
			return errors.New("invalid draft")
		}
	}
	raw, err := json.Marshal(d)
	if err != nil {
		return errors.New("invalid draft")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(`DELETE FROM drafts WHERE chat_jid=?`, d.ChatJID); err != nil {
		return err
	}
	if _, err = tx.Exec(`INSERT INTO drafts(chat_jid,data) VALUES(?,?)`, d.ChatJID, raw); err != nil {
		return err
	}
	if _, err = tx.Exec(`DELETE FROM drafts WHERE sequence IN (SELECT sequence FROM drafts ORDER BY sequence DESC LIMIT -1 OFFSET 500)`); err != nil {
		return err
	}
	return tx.Commit()
}

// GetDraft returns the saved draft, or nil if there is none.
func (s *Store) GetDraft(jid string) (*Draft, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var raw []byte
	err := s.db.QueryRow(`SELECT data FROM drafts WHERE chat_jid=?`, jid).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var d Draft
	if json.Unmarshal(raw, &d) != nil {
		return nil, errors.New("invalid draft")
	}
	return &d, nil
}

// DeleteDraft removes the saved compose state for one chat.
func (s *Store) DeleteDraft(jid string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`DELETE FROM drafts WHERE chat_jid=?`, jid)
	return err
}
