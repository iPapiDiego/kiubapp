package store

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"time"
)

type StatusItem struct {
	ID         string  `json:"id"`
	Kind       string  `json:"kind"`
	Text       *string `json:"text"`
	Background *string `json:"background"`
	Timestamp  int64   `json:"timestamp"`
	Viewed     bool    `json:"viewed"`
	Media      *Media  `json:"-"`
}
type StatusGroup struct {
	JID   string       `json:"jid"`
	Name  string       `json:"name"`
	Items []StatusItem `json:"items"`
}
type Call struct {
	ID        string `json:"id"`
	ChatJID   string `json:"chat_jid"`
	Name      string `json:"name"`
	Direction string `json:"direction"`
	Kind      string `json:"kind"`
	Timestamp int64  `json:"timestamp"`
	Duration  *int64 `json:"duration_s"`
	CallerJID string `json:"-"`
}

func (s *Store) migrateF5() error {
	_, err := s.db.Exec(`CREATE TABLE IF NOT EXISTS statuses(jid TEXT NOT NULL,id TEXT NOT NULL,ts INTEGER NOT NULL,viewed INTEGER NOT NULL DEFAULT 0,name TEXT NOT NULL,data BLOB NOT NULL,source BLOB,PRIMARY KEY(jid,id));CREATE INDEX IF NOT EXISTS status_ts ON statuses(ts);CREATE TABLE IF NOT EXISTS calls(id TEXT PRIMARY KEY,ts INTEGER NOT NULL,data BLOB NOT NULL,caller TEXT NOT NULL DEFAULT '',chat_jid TEXT NOT NULL DEFAULT '');CREATE INDEX IF NOT EXISTS calls_ts ON calls(ts DESC,id DESC);CREATE INDEX IF NOT EXISTS calls_chat ON calls(chat_jid);`)
	return err
}

// PutStatus preserva el visto y elimina estados caducados.
func (s *Store) PutStatus(jid, name string, item StatusItem, source []byte, now time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if item.Timestamp <= now.Add(-24*time.Hour).Unix() || item.Timestamp > now.Add(5*time.Minute).Unix() {
		return nil
	}
	item.clamp()
	name = ClipRunes(name, MaxNameRunes)
	b, err := json.Marshal(struct {
		Item  StatusItem `json:"item"`
		Media *Media     `json:"media"`
	}{item, item.Media})
	if err != nil {
		return err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	_, err = tx.Exec(`INSERT INTO statuses(jid,id,ts,viewed,name,data,source) VALUES(?,?,?,?,?,?,?) ON CONFLICT(jid,id) DO UPDATE SET ts=excluded.ts,name=excluded.name,data=excluded.data,source=COALESCE(excluded.source,statuses.source),viewed=MAX(statuses.viewed,excluded.viewed)`, jid, item.ID, item.Timestamp, item.Viewed, name, b, source)
	if err != nil {
		return err
	}
	if _, err = tx.Exec(`DELETE FROM statuses WHERE ts<=?`, now.Add(-24*time.Hour).Unix()); err != nil {
		return err
	}
	return tx.Commit()
}
func (s *Store) Statuses(now time.Time) ([]StatusGroup, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.db.Exec(`DELETE FROM statuses WHERE ts<=?`, now.Add(-24*time.Hour).Unix()); err != nil {
		return nil, err
	}
	rows, err := s.db.Query(`SELECT jid,name,data,viewed FROM statuses WHERE ts>? AND ts<=? ORDER BY ts DESC,id DESC`, now.Add(-24*time.Hour).Unix(), now.Add(5*time.Minute).Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	groups := []StatusGroup{}
	index := map[string]int{}
	for rows.Next() {
		var jid, name string
		var b []byte
		var viewed bool
		var item StatusItem
		if err = rows.Scan(&jid, &name, &b, &viewed); err != nil {
			return nil, err
		}
		var record struct {
			Item  StatusItem `json:"item"`
			Media *Media     `json:"media"`
		}
		if err = json.Unmarshal(b, &record); err != nil {
			return nil, err
		}
		item = record.Item
		item.Media = record.Media
		item.clamp()
		name = ClipRunes(name, MaxNameRunes)
		item.Viewed = viewed
		i, ok := index[jid]
		if !ok {
			i = len(groups)
			index[jid] = i
			groups = append(groups, StatusGroup{JID: jid, Name: name, Items: []StatusItem{}})
		}
		groups[i].Items = append(groups[i].Items, item)
	}
	return groups, rows.Err()
}
func (s *Store) MarkStatusSeen(jid, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(`UPDATE statuses SET viewed=1 WHERE jid=? AND id=? AND ts>?`, jid, id, time.Now().Add(-24*time.Hour).Unix())
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return errors.New("status unavailable")
	}
	return nil
}
func (s *Store) Status(jid, id string) (StatusItem, []byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var item StatusItem
	var b, src []byte
	var viewed bool
	err := s.db.QueryRow(`SELECT data,source,viewed FROM statuses WHERE jid=? AND id=? AND ts>?`, jid, id, time.Now().Add(-24*time.Hour).Unix()).Scan(&b, &src, &viewed)
	if err == nil {
		var record struct {
			Item  StatusItem `json:"item"`
			Media *Media     `json:"media"`
		}
		err = json.Unmarshal(b, &record)
		item = record.Item
		item.Media = record.Media
		item.clamp()
		item.Viewed = viewed
	}
	return item, src, err
}
func (s *Store) PutCall(c Call) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	c.Name = ClipRunes(c.Name, MaxNameRunes)
	b, err := json.Marshal(c)
	if err != nil {
		return err
	}
	_, err = s.db.Exec(`INSERT INTO calls(id,ts,data,caller,chat_jid) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET ts=excluded.ts,data=excluded.data,caller=CASE WHEN excluded.caller='' THEN calls.caller ELSE excluded.caller END,chat_jid=excluded.chat_jid`, c.ID, c.Timestamp, b, c.CallerJID, c.ChatJID)
	return err
}
func (s *Store) GetCall(id string) (Call, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var c Call
	var b []byte
	var caller string
	err := s.db.QueryRow(`SELECT data,caller FROM calls WHERE id=?`, id).Scan(&b, &caller)
	if err == nil {
		err = json.Unmarshal(b, &c)
		c.CallerJID = caller
	}
	return c, err
}
func (s *Store) Calls(before *string, limit int) ([]Call, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	type cursor struct {
		T int64  `json:"t"`
		I string `json:"i"`
	}
	key := cursor{1 << 62, "~"}
	if before != nil {
		var ts int64
		err := s.db.QueryRow(`SELECT ts FROM calls WHERE id=?`, *before).Scan(&ts)
		if err == nil {
			key = cursor{ts, *before}
		} else {
			b, e := base64.RawURLEncoding.DecodeString(*before)
			if e != nil || json.Unmarshal(b, &key) != nil || key.I == "" {
				return nil, errors.New("invalid cursor")
			}
		}
	}
	rows, err := s.db.Query(`SELECT data FROM calls WHERE (ts<? OR (ts=? AND id<?)) ORDER BY ts DESC,id DESC LIMIT ?`, key.T, key.T, key.I, limit)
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

// MergeF5 reúne estados y llamadas cuando se descubre una equivalencia LID→PN.
func (s *Store) MergeF5(lid, pn string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var n int
	if err := s.db.QueryRow(`SELECT (SELECT COUNT(*) FROM statuses WHERE jid=?)+(SELECT COUNT(*) FROM calls WHERE chat_jid=?)`, lid, lid).Scan(&n); err != nil || n == 0 {
		return false, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	_, err = tx.Exec(`UPDATE statuses SET viewed=MAX(viewed,COALESCE((SELECT old.viewed FROM statuses old WHERE old.jid=? AND old.id=statuses.id),0)),source=COALESCE(source,(SELECT old.source FROM statuses old WHERE old.jid=? AND old.id=statuses.id)) WHERE jid=?`, lid, lid, pn)
	if err != nil {
		return false, err
	}
	if _, err = tx.Exec(`UPDATE OR IGNORE statuses SET jid=? WHERE jid=?`, pn, lid); err != nil {
		return false, err
	}
	if _, err = tx.Exec(`DELETE FROM statuses WHERE jid=?`, lid); err != nil {
		return false, err
	}
	if _, err = tx.Exec(`UPDATE calls SET chat_jid=?,data=json_set(CAST(data AS TEXT),'$.chat_jid',?) WHERE chat_jid=?`, pn, pn, lid); err != nil {
		return false, err
	}
	return true, tx.Commit()
}
