package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"sort"
	"strings"
	"time"

	"go.mau.fi/whatsmeow/types"
)

// readAllSecondID marca leído todo el segundo de la marca (recibo de chat completo).
const readAllSecondID = "\U0010ffff"

var excludedUnreadKinds = []string{"deleted", "system"}
var unreadPredicate = buildUnreadPredicate()

func buildUnreadPredicate() string {
	parts := make([]string, len(excludedUnreadKinds))
	for i, k := range excludedUnreadKinds {
		parts[i] = "'" + k + "'"
	}
	return `COALESCE(json_extract(data,'$.from_me'),0)=0 AND COALESCE(json_extract(data,'$.kind'),'') NOT IN (` + strings.Join(parts, ",") + ")"
}

// CountsUnread indica si un mensaje entrante participa en el contador.
func CountsUnread(m Message) bool {
	if m.FromMe {
		return false
	}
	for _, kind := range excludedUnreadKinds {
		if m.Kind == kind {
			return false
		}
	}
	return true
}

// ReadCursor marca por chat hasta qué segundo se ha leído y, dentro de ese
// segundo, qué identificadores concretos llegaron en un recibo. Solo avanza:
// el segundo nunca retrocede y los identificadores de su frontera solo crecen.
type ReadCursor struct {
	Valid     bool
	Timestamp int64
	Whole     bool
	IDs       map[string]bool
}

func cloneReadCursor(c ReadCursor) ReadCursor {
	out := c
	if c.IDs != nil {
		out.IDs = make(map[string]bool, len(c.IDs))
		for id := range c.IDs {
			out.IDs[id] = true
		}
	}
	return out
}

// reads indica si un mensaje queda por detrás de la marca de lectura.
func (c ReadCursor) reads(timestamp int64, id string) bool {
	if !c.Valid {
		return false
	}
	if timestamp < c.Timestamp {
		return true
	}
	if timestamp > c.Timestamp {
		return false
	}
	return c.Whole || c.IDs[id]
}

type cursorQueryer interface {
	QueryRow(query string, args ...any) *sql.Row
	Query(query string, args ...any) (*sql.Rows, error)
}

func readCursorFrom(q cursorQueryer, jid string) (ReadCursor, error) {
	var c ReadCursor
	var legacy string
	err := q.QueryRow(`SELECT timestamp,message_id FROM read_cursors WHERE chat_jid=?`, jid).Scan(&c.Timestamp, &legacy)
	if errors.Is(err, sql.ErrNoRows) {
		return ReadCursor{}, nil
	}
	if err != nil {
		return ReadCursor{}, err
	}
	c.Valid = true
	rows, err := q.Query(`SELECT message_id FROM read_cursor_ids WHERE chat_jid=?`, jid)
	if err != nil {
		return ReadCursor{}, err
	}
	c.IDs = map[string]bool{}
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return ReadCursor{}, err
		}
		if id == readAllSecondID {
			c.Whole = true
		} else {
			c.IDs[id] = true
		}
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return ReadCursor{}, err
	}
	rows.Close()
	// Compatibilidad con marcas escritas antes de existir read_cursor_ids.
	if len(c.IDs) == 0 && !c.Whole && legacy != "" {
		if legacy == readAllSecondID {
			c.Whole = true
		} else {
			c.IDs[legacy] = true
		}
	}
	return c, nil
}

func writeCursorTx(tx *sql.Tx, jid string, c ReadCursor) error {
	if !c.Valid {
		return nil
	}
	rep := ""
	if c.Whole {
		rep = readAllSecondID
	} else {
		for id := range c.IDs {
			if id > rep {
				rep = id
			}
		}
	}
	if _, err := tx.Exec(`INSERT INTO read_cursors(chat_jid,timestamp,message_id) VALUES(?,?,?)
ON CONFLICT(chat_jid) DO UPDATE SET timestamp=excluded.timestamp,message_id=excluded.message_id`, jid, c.Timestamp, rep); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM read_cursor_ids WHERE chat_jid=?`, jid); err != nil {
		return err
	}
	if c.Whole {
		_, err := tx.Exec(`INSERT INTO read_cursor_ids(chat_jid,message_id) VALUES(?,?)`, jid, readAllSecondID)
		return err
	}
	for id := range c.IDs {
		if _, err := tx.Exec(`INSERT OR IGNORE INTO read_cursor_ids(chat_jid,message_id) VALUES(?,?)`, jid, id); err != nil {
			return err
		}
	}
	return nil
}

func mergeReadCursor(a, b ReadCursor) ReadCursor {
	if !a.Valid {
		return cloneReadCursor(b)
	}
	if !b.Valid {
		return cloneReadCursor(a)
	}
	if a.Timestamp > b.Timestamp {
		return cloneReadCursor(a)
	}
	if b.Timestamp > a.Timestamp {
		return cloneReadCursor(b)
	}
	out := cloneReadCursor(a)
	out.Whole = a.Whole || b.Whole
	if out.Whole {
		out.IDs = map[string]bool{}
		return out
	}
	if out.IDs == nil {
		out.IDs = map[string]bool{}
	}
	for id := range b.IDs {
		out.IDs[id] = true
	}
	return out
}

// mergeReadCursorTx traslada la marca de source a target conservando la mayor.
func mergeReadCursorTx(tx *sql.Tx, source, target string) error {
	src, err := readCursorFrom(tx, source)
	if err != nil {
		return err
	}
	if src.Valid {
		dst, err := readCursorFrom(tx, target)
		if err != nil {
			return err
		}
		if err = writeCursorTx(tx, target, mergeReadCursor(dst, src)); err != nil {
			return err
		}
	}
	if _, err = tx.Exec(`DELETE FROM read_cursor_ids WHERE chat_jid=?`, source); err != nil {
		return err
	}
	_, err = tx.Exec(`DELETE FROM read_cursors WHERE chat_jid=?`, source)
	return err
}

// countUnreadAfterCursor cuenta los entrantes no leídos que quedan tras la marca
// y, si se indica since, solo los posteriores a esa hora (vaciado).
func countUnreadAfterCursor(q cursorQueryer, jid string, c ReadCursor, since int64, hasSince bool) (int, error) {
	query := `SELECT COUNT(*) FROM messages WHERE chat_jid=? AND ` + unreadPredicate
	args := []any{jid}
	if hasSince {
		query += ` AND timestamp>?`
		args = append(args, since)
	}
	if c.Valid {
		if c.Whole {
			query += ` AND timestamp>?`
			args = append(args, c.Timestamp)
		} else {
			query += ` AND (timestamp>? OR (timestamp=?`
			args = append(args, c.Timestamp, c.Timestamp)
			if len(c.IDs) > 0 {
				ids := make([]string, 0, len(c.IDs))
				for id := range c.IDs {
					ids = append(ids, id)
				}
				sort.Strings(ids)
				query += ` AND id NOT IN (` + strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",") + `)`
				for _, id := range ids {
					args = append(args, id)
				}
			}
			query += `))`
		}
	}
	var count int
	err := q.QueryRow(query, args...).Scan(&count)
	return count, err
}

// applyReadTx persiste la marca si cambió y recalcula el contador sin subirlo.
func applyReadTx(tx *sql.Tx, jid string, next ReadCursor, cursorChanged bool) (Chat, bool, error) {
	var raw []byte
	err := tx.QueryRow(`SELECT data FROM chats WHERE jid=?`, jid).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return Chat{}, false, nil
	}
	if err != nil {
		return Chat{}, false, err
	}
	var chat Chat
	if err = json.Unmarshal(raw, &chat); err != nil {
		return Chat{}, false, err
	}
	if cursorChanged {
		if err = writeCursorTx(tx, jid, next); err != nil {
			return Chat{}, false, err
		}
	}
	count, err := countUnreadAfterCursor(tx, jid, next, 0, false)
	if err != nil {
		return Chat{}, false, err
	}
	changed := cursorChanged
	if count < chat.Unread {
		chat.Unread = count
		changed = true
	}
	if !changed {
		return Chat{}, false, nil
	}
	chat.LocalActivity = time.Now().Unix()
	raw, err = json.Marshal(chat)
	if err != nil {
		return Chat{}, false, err
	}
	if _, err = tx.Exec(`UPDATE chats SET data=? WHERE jid=?`, raw, jid); err != nil {
		return Chat{}, false, err
	}
	return chat, true, nil
}

// AdvanceReadIDs avanza la marca con los identificadores conocidos del recibo.
func (s *Store) AdvanceReadIDs(jid string, ids []string) (Chat, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return Chat{}, false, err
	}
	defer tx.Rollback()
	for _, id := range ids {
		if id == "" {
			continue
		}
		if _, err = tx.Exec(`DELETE FROM pending_receipts WHERE chat_jid=? AND id=?`, jid, id); err != nil {
			return Chat{}, false, err
		}
	}
	type foundID struct {
		timestamp int64
		id        string
	}
	var found []foundID
	has := false
	var maxTs int64
	for _, id := range ids {
		var c foundID
		err = tx.QueryRow(`SELECT timestamp,id FROM messages WHERE chat_jid=? AND id=? AND `+unreadPredicate, jid, id).Scan(&c.timestamp, &c.id)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return Chat{}, false, err
		}
		found = append(found, c)
		if !has || c.timestamp > maxTs {
			maxTs = c.timestamp
			has = true
		}
	}
	if !has {
		return Chat{}, false, nil
	}
	previous, err := readCursorFrom(tx, jid)
	if err != nil {
		return Chat{}, false, err
	}
	if previous.Valid && maxTs < previous.Timestamp {
		return Chat{}, false, nil
	}
	next := cloneReadCursor(previous)
	cursorChanged := false
	if !previous.Valid || maxTs > previous.Timestamp {
		next = ReadCursor{Valid: true, Timestamp: maxTs, IDs: map[string]bool{}}
		for _, item := range found {
			if item.timestamp == maxTs {
				next.IDs[item.id] = true
			}
		}
		cursorChanged = true
	} else if !next.Whole {
		if next.IDs == nil {
			next.IDs = map[string]bool{}
		}
		for _, item := range found {
			if item.timestamp == maxTs && !next.IDs[item.id] {
				next.IDs[item.id] = true
				cursorChanged = true
			}
		}
	}
	chat, changed, err := applyReadTx(tx, jid, next, cursorChanged)
	if err != nil {
		return Chat{}, false, err
	}
	if err = tx.Commit(); err != nil {
		return Chat{}, false, err
	}
	if changed {
		chat, err = s.get(jid)
	}
	return chat, changed, err
}

// AdvanceReadTime marca como leído todo hasta el final del segundo indicado.
func (s *Store) AdvanceReadTime(jid string, timestamp int64) (Chat, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return Chat{}, false, err
	}
	defer tx.Rollback()
	previous, err := readCursorFrom(tx, jid)
	if err != nil {
		return Chat{}, false, err
	}
	if _, err = tx.Exec(`DELETE FROM pending_receipts WHERE chat_jid=? AND id IN (SELECT id FROM messages WHERE chat_jid=? AND timestamp<=?)`, jid, jid, timestamp); err != nil {
		return Chat{}, false, err
	}
	next := cloneReadCursor(previous)
	cursorChanged := false
	if !previous.Valid || timestamp > previous.Timestamp {
		next = ReadCursor{Valid: true, Timestamp: timestamp, Whole: true}
		cursorChanged = true
	} else if timestamp == previous.Timestamp && !previous.Whole {
		next.Whole = true
		next.IDs = map[string]bool{}
		cursorChanged = true
	}
	chat, changed, err := applyReadTx(tx, jid, next, cursorChanged)
	if err != nil {
		return Chat{}, false, err
	}
	if err = tx.Commit(); err != nil {
		return Chat{}, false, err
	}
	if changed {
		chat, err = s.get(jid)
	}
	return chat, changed, err
}

// UpdateIncoming actualiza el chat y cuenta una fila nueva aún no leída.
func (s *Store) UpdateIncoming(jid string, m Message, fresh bool, fn func(*Chat)) (Chat, error) {
	return s.UpdateIncomingState(jid, m, fresh, false, fn)
}

// UpdateIncomingState cuenta también el real que sustituye a una espera apuntada.
func (s *Store) UpdateIncomingState(jid string, m Message, fresh, replacement bool, fn func(*Chat)) (Chat, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, err := s.get(jid)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return c, err
	}
	if errors.Is(err, sql.ErrNoRows) {
		j, _ := types.ParseJID(jid)
		c = Chat{JID: jid, Name: FallbackName(j), Kind: KindForJID(j)}
	}
	cursor, err := readCursorFrom(s.db, jid)
	if err != nil {
		return c, err
	}
	count := false
	if CountsUnread(m) {
		if fresh {
			count = !cursor.reads(m.Timestamp, m.ID)
		} else if replacement {
			pending, pendingErr := hasPendingReceipt(s.db, jid, m.ID)
			if pendingErr != nil {
				return c, pendingErr
			}
			count = pending
		}
	}
	if count {
		c.Unread++
	}
	fn(&c)
	return c, s.put(c)
}

// UnreadAfterCursor cuenta solo filas posteriores a una marca persistente.
func (s *Store) UnreadAfterCursor(jid string) (int, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, err := readCursorFrom(s.db, jid)
	if err != nil {
		return 0, false, err
	}
	if !c.Valid {
		return 0, false, nil
	}
	count, err := countUnreadAfterCursor(s.db, jid, c, 0, false)
	return count, true, err
}
