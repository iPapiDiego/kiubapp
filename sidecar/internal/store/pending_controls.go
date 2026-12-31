package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"go.mau.fi/whatsmeow/types"
)

// PendingControl conserva el autor y el contenido de un control recibido.
type PendingControl struct {
	Chat, ID, Actor, ActorAlt, Kind     string
	FromMe, Admin, ExistingOnly         bool
	EventTime, ReceivedAt, ExpectedTime int64
	SessionEpoch, ChatEpoch             int64
	EnforceEpoch                        bool
	Content                             Message
	Source                              []byte
}

// ControlMatch comprueba la identidad del autor sin modificar el almacén.
type ControlMatch func(PendingControl, Message) bool

// IncomingOptions aplica los controles en la misma transacción que el original.
type IncomingOptions struct {
	Now   time.Time
	Match ControlMatch
}

// SaveControl guarda un control o lo aplica al mensaje que ya existe.
func (s *Store) SaveControl(c PendingControl, match ControlMatch) (Message, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return Message{}, false, err
	}
	defer tx.Rollback()
	if c.EnforceEpoch {
		sessionEpoch, chatEpoch, e := controlEpochTx(tx, c.Chat)
		if e != nil {
			return Message{}, false, e
		}
		if sessionEpoch != c.SessionEpoch || chatEpoch != c.ChatEpoch {
			return Message{}, false, tx.Commit()
		}
	}
	if _, err = tx.Exec(`DELETE FROM pending_controls WHERE received_at<?`, c.ReceivedAt-int64((30*24*time.Hour).Seconds())); err != nil {
		return Message{}, false, err
	}
	var before int64
	err = tx.QueryRow(`SELECT before_ts FROM cleared_chats WHERE chat_jid=?`, c.Chat).Scan(&before)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return Message{}, false, err
	}
	if err == nil && c.EventTime/1000 <= before {
		return Message{}, false, tx.Commit()
	}
	if c.ExistingOnly {
		var timestamp int64
		err = tx.QueryRow(`SELECT COALESCE(json_extract(data,'$.timestamp'),timestamp) FROM messages WHERE chat_jid=? AND id=?`, c.Chat, c.ID).Scan(&timestamp)
		if errors.Is(err, sql.ErrNoRows) {
			return Message{}, false, tx.Commit()
		}
		if err != nil {
			return Message{}, false, err
		}
		if timestamp != c.ExpectedTime {
			return Message{}, false, tx.Commit()
		}
	}
	content, err := json.Marshal(controlPayload{Message: c.Content, Source: c.Source})
	if err != nil {
		return Message{}, false, err
	}
	_, err = tx.Exec(`INSERT INTO pending_controls(chat_jid,message_id,actor,actor_alt,from_me,kind,event_time,received_at,admin,content) VALUES(?,?,?,?,?,?,?,?,?,?)`, c.Chat, c.ID, c.Actor, c.ActorAlt, c.FromMe, c.Kind, c.EventTime, c.ReceivedAt, c.Admin, content)
	if err != nil {
		return Message{}, false, err
	}
	// Primero el tope por autor para que una ráfaga no expulse legítimos por el global.
	if err = capAuthorControlsTx(tx, c, match); err != nil {
		return Message{}, false, err
	}
	if _, err = tx.Exec(`DELETE FROM pending_controls WHERE seq IN (SELECT seq FROM pending_controls ORDER BY received_at DESC,seq DESC LIMIT -1 OFFSET 1000)`); err != nil {
		return Message{}, false, err
	}
	var raw []byte
	err = tx.QueryRow(`SELECT data FROM messages WHERE chat_jid=? AND id=?`, c.Chat, c.ID).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return Message{}, false, tx.Commit()
	}
	if err != nil {
		return Message{}, false, err
	}
	var m Message
	if err = unmarshalStoredMessage(raw, &m); err != nil {
		return Message{}, false, err
	}
	if m.Kind == "waiting" {
		return Message{}, false, tx.Commit()
	}
	changed, err := applyPendingTx(tx, &m, &IncomingOptions{Now: time.Unix(c.ReceivedAt, 0), Match: match}, nil)
	if err != nil {
		return Message{}, false, err
	}
	if changed {
		raw, err = marshalStoredMessage(m)
		if err != nil {
			return Message{}, false, err
		}
		if _, err = tx.Exec(`UPDATE messages SET data=? WHERE chat_jid=? AND id=?`, raw, c.Chat, c.ID); err != nil {
			return Message{}, false, err
		}
		if m.Kind == "deleted" {
			for _, q := range []string{`DELETE FROM media_sources WHERE chat_jid=? AND id=?`, `DELETE FROM reactions WHERE chat_jid=? AND message_id=?`, `DELETE FROM pinned_messages WHERE chat_jid=? AND message_id=?`, `DELETE FROM poll_votes WHERE chat_jid=? AND message_id=?`} {
				if _, err = tx.Exec(q, c.Chat, c.ID); err != nil {
					return Message{}, false, err
				}
			}
		}
	}
	if err = tx.Commit(); err != nil {
		return Message{}, false, err
	}
	return m, changed, nil
}

type controlPayload struct {
	Message Message
	Source  []byte
}

func controlAliasKey(raw string) string {
	if raw == "" {
		return ""
	}
	if jid, err := types.ParseJID(raw); err == nil {
		return jid.ToNonAD().String()
	}
	return raw
}

func controlAliasSet(actor, alt string) map[string]bool {
	set := map[string]bool{}
	for _, raw := range []string{actor, alt} {
		if key := controlAliasKey(raw); key != "" {
			set[key] = true
		}
	}
	return set
}

func aliasSetsIntersect(a, b map[string]bool) bool {
	for key := range a {
		if b[key] {
			return true
		}
	}
	return false
}

// capAuthorControlsTx limita a 200 los pendientes por chat y autor, uniendo alias LID y número.
func capAuthorControlsTx(tx *sql.Tx, fresh PendingControl, match ControlMatch) error {
	rows, err := tx.Query(`SELECT seq,actor,actor_alt,from_me FROM pending_controls WHERE chat_jid=? ORDER BY received_at ASC,seq ASC`, fresh.Chat)
	if err != nil {
		return err
	}
	type pendingRow struct {
		seq     int64
		actor   string
		alt     string
		fromMe  bool
		aliases map[string]bool
	}
	var all []pendingRow
	for rows.Next() {
		var row pendingRow
		if err = rows.Scan(&row.seq, &row.actor, &row.alt, &row.fromMe); err != nil {
			rows.Close()
			return err
		}
		row.aliases = controlAliasSet(row.actor, row.alt)
		all = append(all, row)
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	aliases := controlAliasSet(fresh.Actor, fresh.ActorAlt)
	if len(aliases) == 0 {
		return nil
	}
	probeAuthor := fresh.Actor
	if probeAuthor == "" {
		probeAuthor = fresh.ActorAlt
	}
	probe := Message{ChatJID: fresh.Chat, SenderJID: probeAuthor}
	inGroup := make([]bool, len(all))
	for changed := true; changed; {
		changed = false
		for i, row := range all {
			if inGroup[i] {
				continue
			}
			same := aliasSetsIntersect(aliases, row.aliases)
			if !same && match != nil && probe.SenderJID != "" {
				same = match(PendingControl{Chat: fresh.Chat, Actor: row.actor, ActorAlt: row.alt, FromMe: row.fromMe}, probe)
			}
			if !same {
				continue
			}
			inGroup[i] = true
			changed = true
			for key := range row.aliases {
				aliases[key] = true
			}
		}
	}
	var seqs []int64
	for i, row := range all {
		if inGroup[i] {
			seqs = append(seqs, row.seq)
		}
	}
	if len(seqs) <= 200 {
		return nil
	}
	for _, seq := range seqs[:len(seqs)-200] {
		if _, err = tx.Exec(`DELETE FROM pending_controls WHERE seq=?`, seq); err != nil {
			return err
		}
	}
	return nil
}

func applyPendingTx(tx *sql.Tx, m *Message, opts *IncomingOptions, source *[]byte) (bool, error) {
	if opts == nil || opts.Match == nil || m.Kind == "waiting" {
		return false, nil
	}
	rows, err := tx.Query(`SELECT actor,actor_alt,from_me,kind,event_time,received_at,admin,content FROM pending_controls WHERE chat_jid=? AND message_id=? ORDER BY event_time,seq`, m.ChatJID, m.ID)
	if err != nil {
		return false, err
	}
	var controls []PendingControl
	for rows.Next() {
		c := PendingControl{Chat: m.ChatJID, ID: m.ID}
		var data []byte
		if err = rows.Scan(&c.Actor, &c.ActorAlt, &c.FromMe, &c.Kind, &c.EventTime, &c.ReceivedAt, &c.Admin, &data); err != nil {
			rows.Close()
			return false, err
		}
		var payload controlPayload
		if err = json.Unmarshal(data, &payload); err != nil {
			rows.Close()
			return false, err
		}
		c.Content, c.Source = payload.Message, payload.Source
		controls = append(controls, c)
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return false, err
	}
	rows.Close()
	if len(controls) == 0 {
		return false, nil
	}
	var version int64
	err = tx.QueryRow(`SELECT event_time FROM edit_versions WHERE chat_jid=? AND message_id=?`, m.ChatJID, m.ID).Scan(&version)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return false, err
	}
	changed, deleted := false, m.Kind == "deleted"
	for _, c := range controls {
		if !opts.Match(c, *m) && !(c.Kind == "revoke" && c.Admin) {
			continue
		}
		if c.Kind == "revoke" {
			deleted = true
			changed = true
			continue
		}
		if c.Kind != "edit" || deleted || m.ViewOnce || c.EventTime < version {
			continue
		}
		if source != nil && m.Media == nil {
			*source = c.Source
		}
		m.Text, m.Caption, m.Kind = c.Content.Text, c.Content.Caption, c.Content.Kind
		m.Link, m.Mentions = c.Content.Link, c.Content.Mentions
		m.Edited = true
		version = c.EventTime
		changed = true
	}
	if deleted {
		m.Kind = "deleted"
		m.Text = nil
		m.Caption = nil
		m.Media = nil
		m.Link = nil
		m.Poll = nil
		m.Location = nil
		m.Contacts = nil
		m.Quoted = nil
		m.Reactions = nil
		m.RetryPayload = nil
	} else if changed {
		if _, err = tx.Exec(`INSERT INTO edit_versions(chat_jid,message_id,event_time) VALUES(?,?,?) ON CONFLICT(chat_jid,message_id) DO UPDATE SET event_time=MAX(event_time,excluded.event_time)`, m.ChatJID, m.ID, version); err != nil {
			return false, err
		}
	}
	deleteSQL := `DELETE FROM pending_controls WHERE chat_jid=? AND message_id=?`
	if m.ViewOnce && !deleted {
		deleteSQL += ` AND kind!='edit'`
	}
	if _, err = tx.Exec(deleteSQL, m.ChatJID, m.ID); err != nil {
		return false, err
	}
	return changed, nil
}

func rekeyControlTx(tx *sql.Tx, lid, pn string) error {
	if err := mergeReadCursorTx(tx, lid, pn); err != nil {
		return err
	}
	for _, q := range []string{
		`UPDATE pending_controls SET chat_jid=? WHERE chat_jid=?`,
		`INSERT OR IGNORE INTO pending_receipts(chat_jid,id) SELECT ?,id FROM pending_receipts WHERE chat_jid=?`,
		`INSERT OR IGNORE INTO early_reads(chat_jid,id,received_at) SELECT ?,id,received_at FROM early_reads WHERE chat_jid=?`,
		`INSERT INTO cleared_chats(chat_jid,before_ts) SELECT ?,before_ts FROM cleared_chats WHERE chat_jid=? ON CONFLICT(chat_jid) DO UPDATE SET before_ts=MAX(before_ts,excluded.before_ts)`,
		`INSERT INTO edit_versions(chat_jid,message_id,event_time) SELECT ?,message_id,event_time FROM edit_versions WHERE chat_jid=? ON CONFLICT(chat_jid,message_id) DO UPDATE SET event_time=MAX(event_time,excluded.event_time)`,
	} {
		if _, err := tx.Exec(q, pn, lid); err != nil {
			return err
		}
	}
	for _, q := range []string{`DELETE FROM pending_receipts WHERE chat_jid=?`, `DELETE FROM early_reads WHERE chat_jid=?`, `DELETE FROM cleared_chats WHERE chat_jid=?`, `DELETE FROM edit_versions WHERE chat_jid=?`} {
		if _, err := tx.Exec(q, lid); err != nil {
			return err
		}
	}
	return nil
}
