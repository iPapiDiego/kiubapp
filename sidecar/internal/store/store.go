// Package store guarda exclusivamente la lista de chats y el último mensaje.
package store

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	"go.mau.fi/whatsmeow/types"
	"golang.org/x/text/unicode/norm"
	_ "modernc.org/sqlite"
)

type Last struct {
	Preview    string  `json:"preview"`
	FromMe     bool    `json:"from_me"`
	Timestamp  int64   `json:"timestamp"`
	Status     *string `json:"status"`
	ID         string  `json:"-"`
	Kind       string  `json:"kind,omitempty"`
	Duration   *uint32 `json:"duration_s,omitempty"`
	SenderName string  `json:"sender_name,omitempty"`
}
type Chat struct {
	JID      string `json:"jid"`
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	Last     *Last  `json:"last"`
	Unread   int    `json:"unread"`
	Pinned   bool   `json:"pinned"`
	Archived bool   `json:"archived"`
	Muted    bool   `json:"muted"`
	// MutedUntil es el fin del silencio en segundos Unix; 0 es siempre o sin silencio.
	MutedUntil  int64 `json:"muted_until,omitempty"`
	Favorite    bool  `json:"favorite"`
	ContactOnly bool  `json:"contact_only,omitempty"`
	// Comunidad del grupo: padre enlazado, si es la comunidad y si es su grupo de avisos.
	CommunityJID   string `json:"community_jid,omitempty"`
	IsCommunity    bool   `json:"is_community,omitempty"`
	IsAnnouncement bool   `json:"is_announcement,omitempty"`
	// LocalActivity marca la última actividad propia (mensaje en vivo o lectura)
	// para no restaurar estado más viejo desde HistorySync.
	LocalActivity int64 `json:"local_activity,omitempty"`
	// Call es la llamada más reciente; se deriva de la tabla calls al leer.
	Call *ChatCall `json:"call,omitempty"`
}
type Query struct {
	Filter   string  `json:"filter"`
	Archived bool    `json:"archived"`
	Query    string  `json:"query"`
	Limit    int     `json:"limit"`
	Cursor   *string `json:"cursor"`
}
type Page struct {
	Chats      []Chat  `json:"chats"`
	NextCursor *string `json:"next_cursor"`
}
type Store struct {
	db     *sql.DB
	readDB *sql.DB
	readMu sync.RWMutex
	path   string
	uri    string
	mu     sync.Mutex
	// lastMu serializa la sincronización de Chat.Last.Status y su emisión.
	lastMu        sync.Mutex
	receiptWrites int
}

// Open crea una base privada y aplica las migraciones idempotentes.
func Open(dir string) (*Store, error) {
	p := filepath.Join(dir, "chats.db")
	f, e := os.OpenFile(p, os.O_CREATE|os.O_RDWR, 0600)
	if e != nil {
		return nil, e
	}
	e = f.Chmod(0600)
	if e != nil {
		f.Close()
		return nil, e
	}
	if e = f.Close(); e != nil {
		return nil, e
	}
	uri := (&url.URL{Scheme: "file", Path: p}).String() + "?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_pragma=secure_delete(1)"
	db, e := sql.Open("sqlite", uri)
	if e != nil {
		return nil, e
	}
	db.SetMaxOpenConns(1)
	if _, e = db.Exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL`); e != nil {
		db.Close()
		return nil, e
	}
	_, e = db.Exec(draftSchema + `CREATE TABLE IF NOT EXISTS app_metadata (key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS chats (jid TEXT PRIMARY KEY, data BLOB NOT NULL); CREATE TABLE IF NOT EXISTS last_message (jid TEXT PRIMARY KEY REFERENCES chats(jid) ON DELETE CASCADE, id TEXT NOT NULL);`)
	if e != nil {
		db.Close()
		return nil, e
	}
	s := &Store{db: db, path: p, uri: uri}
	if e = s.migrateMessages(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.migrateF5(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.migrateCalls(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.migratePinned(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.migrateHistoryPending(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.migrateActions(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.repairAllPreviews(); e != nil {
		db.Close()
		return nil, e
	}
	readDB, e := sql.Open("sqlite", uri)
	if e != nil {
		db.Close()
		return nil, e
	}
	readDB.SetMaxOpenConns(4)
	s.readDB = readDB
	return s, nil
}
func (s *Store) Close() error {
	s.readMu.Lock()
	defer s.readMu.Unlock()
	readErr := s.readDB.Close()
	if err := s.db.Close(); err != nil {
		return err
	}
	return readErr
}
func (s *Store) get(jid string) (Chat, error) {
	var b []byte
	var c Chat
	e := s.db.QueryRow("SELECT data FROM chats WHERE jid=?", jid).Scan(&b)
	if e != nil {
		return c, e
	}
	e = json.Unmarshal(b, &c)
	c.clamp()
	c.expireMute(time.Now())
	var call []byte
	if s.db.QueryRow(lastCallSQL, jid).Scan(&call) == nil {
		c.Call = chatCall(call)
	}
	if e == nil && c.Last != nil {
		e = s.db.QueryRow("SELECT id FROM last_message WHERE jid=?", jid).Scan(&c.Last.ID)
		if e == nil && s.repairLast(&c) {
			_ = s.put(c)
		}
	}
	return c, e
}
func (s *Store) Get(jid string) (Chat, error) { s.mu.Lock(); defer s.mu.Unlock(); return s.get(jid) }
func (s *Store) put(c Chat) error {
	c.Call = nil
	b, e := json.Marshal(c)
	if e != nil {
		return e
	}
	tx, e := s.db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	if _, e = tx.Exec("INSERT INTO chats(jid,data) VALUES(?,?) ON CONFLICT(jid) DO UPDATE SET data=excluded.data", c.JID, b); e != nil {
		return e
	}
	if c.Last != nil {
		_, e = tx.Exec("INSERT INTO last_message(jid,id) VALUES(?,?) ON CONFLICT(jid) DO UPDATE SET id=excluded.id", c.JID, c.Last.ID)
	} else {
		_, e = tx.Exec("DELETE FROM last_message WHERE jid=?", c.JID)
	}
	if e != nil {
		return e
	}
	return tx.Commit()
}

// Update serializa lectura y escritura para no perder eventos concurrentes.
func (s *Store) Update(jid string, fn func(*Chat)) (Chat, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, e := s.get(jid)
	if e != nil && !errors.Is(e, sql.ErrNoRows) {
		return c, e
	}
	if errors.Is(e, sql.ErrNoRows) {
		parsed, _ := types.ParseJID(jid)
		c = Chat{JID: jid, Name: FallbackName(parsed), Kind: KindForJID(parsed)}
	}
	fn(&c)
	c.Name = CleanName(c.Name)
	if parsed, err := types.ParseJID(jid); err == nil {
		kind := KindForJID(parsed)
		if kind != "direct" || c.Kind == "" {
			c.Kind = kind
		}
		fallback := FallbackName(parsed)
		if c.Name == "" || c.Name == c.JID || (IsFallbackName(c.Name) && c.Name != fallback) {
			c.Name = fallback
		}
	}
	if c.Name == "" {
		c.Name = "Contacto sin nombre"
	}
	return c, s.put(c)
}

// DetachCommunityGroups deja como grupos normales a los grupos enlazados a una comunidad.
func (s *Store) DetachCommunityGroups(parent string) ([]Chat, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT jid, data FROM chats`)
	if err != nil {
		return nil, err
	}
	var affected []Chat
	for rows.Next() {
		var jid string
		var b []byte
		var c Chat
		if err = rows.Scan(&jid, &b); err != nil {
			rows.Close()
			return nil, err
		}
		if json.Unmarshal(b, &c) != nil || c.CommunityJID != parent {
			continue
		}
		c.CommunityJID = ""
		c.IsAnnouncement = false
		affected = append(affected, c)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	for _, c := range affected {
		if err = s.put(c); err != nil {
			return nil, err
		}
	}
	return affected, nil
}

func (s *Store) Delete(jid string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, q := range []string{"DELETE FROM pinned_messages WHERE chat_jid=?", "DELETE FROM media_sources WHERE chat_jid=?", "DELETE FROM reactions WHERE chat_jid=?", "DELETE FROM messages WHERE chat_jid=?", "DELETE FROM chats WHERE jid=?"} {
		if _, err = tx.Exec(q, jid); err != nil {
			return err
		}
	}
	return tx.Commit()
}
func (s *Store) Clear() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, e := s.db.Exec("DELETE FROM drafts; DELETE FROM pending_history; DELETE FROM deleted_for_me; DELETE FROM message_receipts; DELETE FROM app_metadata; DELETE FROM statuses; DELETE FROM calls; DELETE FROM pinned_messages; DELETE FROM media_sources; DELETE FROM reactions; DELETE FROM messages; DELETE FROM chat_aliases; DELETE FROM chats")
	if e != nil {
		return e
	}
	return s.resetWAL()
}
func folded(x string) string {
	var b strings.Builder
	for _, r := range norm.NFD.String(strings.ToLower(x)) {
		if !unicode.Is(unicode.Mn, r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

type cursor struct {
	P bool   `json:"p"`
	T int64  `json:"t"`
	J string `json:"j"`
	F string `json:"f"`
	A bool   `json:"a"`
	Q string `json:"q"`
	C bool   `json:"c,omitempty"`
}

// ApplyGroupInfo guarda en un chat de grupo su pertenencia a una comunidad.
func ApplyGroupInfo(c *Chat, parent types.JID, isParent, isDefaultSubGroup bool) {
	c.IsCommunity = isParent
	c.IsAnnouncement = isDefaultSubGroup
	if !isParent && !parent.IsEmpty() {
		c.CommunityJID = parent.ToNonAD().String()
	} else {
		c.CommunityJID = ""
	}
}

// IsChannelChat indica si el chat pertenece a Canales.
func IsChannelChat(c Chat) bool {
	return c.Kind == "channel"
}

// IsCommunityChat indica si el chat es una comunidad (grupo padre) o un grupo suyo.
func IsCommunityChat(c Chat) bool {
	return c.Kind == "group" && (c.IsCommunity || c.CommunityJID != "")
}

// IsRealChat indica si el chat tiene último mensaje o metadatos de chat real.
// Los canales y difusiones solo son reales cuando tienen último mensaje.
func IsRealChat(c Chat) bool {
	if c.Kind == "status" {
		return false
	}
	if c.Kind == "channel" || c.Kind == "broadcast" {
		return c.Last != nil
	}
	return c.Last != nil || c.Call != nil || c.Kind == "group" || c.Pinned || c.Archived || c.Muted ||
		c.Favorite || c.Unread > 0
}

func isEmptyNormalGroup(c Chat) bool {
	return c.Kind == "group" && c.Last == nil && c.Call == nil && !IsCommunityChat(c)
}

func before(a, b Chat) bool {
	if a.ContactOnly != b.ContactOnly {
		return !a.ContactOnly
	}
	// Los grupos normales sin mensajes quedan al final, incluso tras fijados.
	if aEmpty, bEmpty := isEmptyNormalGroup(a), isEmptyNormalGroup(b); aEmpty != bEmpty {
		return !aEmpty
	}
	if a.Pinned != b.Pinned {
		return a.Pinned
	}
	if stamp(a) != stamp(b) {
		return stamp(a) > stamp(b)
	}
	return a.JID < b.JID
}

// List devuelve una página estable; los contactos sin chat real solo salen al buscar.
func (s *Store) List(q Query) (Page, error) {
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	result := Page{Chats: []Chat{}}
	var cur cursor
	if q.Cursor != nil {
		b, e := base64.RawURLEncoding.DecodeString(*q.Cursor)
		if e != nil || json.Unmarshal(b, &cur) != nil || cur.J == "" || cur.F != q.Filter || cur.A != q.Archived || cur.Q != q.Query {
			return result, errors.New("invalid cursor")
		}
	}
	rows, e := s.readDB.Query(`SELECT c.data, EXISTS(SELECT 1 FROM messages m WHERE m.chat_jid=c.jid), COALESCE((SELECT lm.id FROM last_message lm WHERE lm.jid=c.jid),''), (SELECT k.data FROM calls k WHERE k.chat_jid=c.jid ORDER BY k.ts DESC,k.id DESC LIMIT 1) FROM chats c`)
	if e != nil {
		return result, e
	}
	searching := strings.TrimSpace(q.Query) != ""
	var all []Chat
	for rows.Next() {
		var b []byte
		var hasMessages int
		var lastID string
		var c Chat
		var call []byte
		if e = rows.Scan(&b, &hasMessages, &lastID, &call); e == nil {
			e = json.Unmarshal(b, &c)
		}
		if e != nil {
			rows.Close()
			return result, e
		}
		if c.Last != nil {
			c.Last.ID = lastID
		}
		c.Call = chatCall(call)
		c.expireMute(time.Now())
		c.ContactOnly = false
		c.clamp()
		c.Name = CleanName(c.Name)
		if jid, err := types.ParseJID(c.JID); err == nil {
			if jid == types.StatusBroadcastJID {
				continue
			}
			kind := KindForJID(jid)
			if kind != "direct" || c.Kind == "" {
				c.Kind = kind
			}
			fallback := FallbackName(jid)
			if c.Name == "" || c.Name == c.JID || (IsFallbackName(c.Name) && c.Name != fallback) {
				c.Name = fallback
			}
		}
		contactOnly := !IsRealChat(c) && hasMessages == 0
		filter := q.Filter
		if filter == "" {
			filter = "all"
		}
		switch filter {
		case "channels":
			if !IsChannelChat(c) {
				continue
			}
			// Un canal archivado sin mensajes no es real y no sale en Archivados.
			if contactOnly && q.Archived {
				continue
			}
			contactOnly = false
		case "communities":
			if !IsCommunityChat(c) {
				continue
			}
			contactOnly = false
		default:
			// Chats: canales, comunidades y grupos de comunidad viven en su sección.
			// Archivados conserva canales y grupos de comunidad archivados.
			if !q.Archived && (IsChannelChat(c) || IsCommunityChat(c)) {
				continue
			}
			if contactOnly && (c.Kind == "channel" || c.Kind == "broadcast") {
				// Canales y difusiones sin mensajes nunca son contactos.
				continue
			}
			if contactOnly && (!searching || q.Archived) {
				continue
			}
		}
		if c.Archived != q.Archived || !strings.Contains(folded(c.Name), folded(q.Query)) {
			continue
		}
		if filter == "unread" && c.Unread == 0 || filter == "favorites" && !c.Favorite || filter == "groups" && c.Kind != "group" {
			continue
		}
		c.ContactOnly = contactOnly
		all = append(all, c)
	}
	e = rows.Err()
	rows.Close()
	if e != nil {
		return result, e
	}
	for i := range all {
		s.repairLastFrom(s.readDB, &all[i])
	}
	sort.Slice(all, func(i, j int) bool { return before(all[i], all[j]) })
	if q.Cursor != nil {
		key := Chat{
			JID: cur.J, Pinned: cur.P, Last: &Last{Timestamp: cur.T}, ContactOnly: cur.C,
		}
		i := 0
		for i < len(all) && !before(key, all[i]) {
			i++
		}
		all = all[i:]
	}
	if len(all) > q.Limit {
		all = all[:q.Limit]
		last := all[len(all)-1]
		b, _ := json.Marshal(cursor{
			last.Pinned, stamp(last), last.JID, q.Filter, q.Archived, q.Query, last.ContactOnly,
		})
		v := base64.RawURLEncoding.EncodeToString(b)
		result.NextCursor = &v
	}
	result.Chats = all
	if result.Chats == nil {
		result.Chats = []Chat{}
	}
	return result, nil
}
