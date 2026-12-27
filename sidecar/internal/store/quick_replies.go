package store

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	// MaxQuickReplies acota cuántas frases rápidas guarda cada cuenta.
	MaxQuickReplies = 200
	// MaxQuickReplyShortcut es la longitud máxima del atajo sin la barra.
	MaxQuickReplyShortcut = 32
	// MaxQuickReplyText es el máximo de caracteres del texto de una frase.
	MaxQuickReplyText = 4000
	// MaxQuickReplyJSONBytes deja margen bajo MaxLine (1 MiB) para listar siempre.
	MaxQuickReplyJSONBytes = 700 * 1024
)

var (
	// ErrQuickReplyInvalid rechaza una frase con datos fuera de contrato.
	ErrQuickReplyInvalid = errors.New("invalid quick reply")
	// ErrQuickReplyDuplicate rechaza un atajo repetido aunque cambien tildes o mayúsculas.
	ErrQuickReplyDuplicate = errors.New("duplicate quick reply")
	// ErrQuickReplyLimit indica que ya hay 200 frases guardadas.
	ErrQuickReplyLimit = errors.New("quick reply limit reached")
	// ErrQuickReplyFull indica que la lista codificada en JSON supera 700 KiB.
	ErrQuickReplyFull = errors.New("No queda espacio para más frases. Borra o acorta alguna.")
)

// QuickReply es una frase rápida privada de la cuenta.
type QuickReply struct {
	ID       string `json:"id"`
	Shortcut string `json:"shortcut"`
	Text     string `json:"text"`
}

// QuickReplyInput es la orden de crear o editar una frase rápida.
type QuickReplyInput struct {
	ID       string `json:"id"`
	Shortcut string `json:"shortcut"`
	Text     string `json:"text"`
}

const quickRepliesSchema = `CREATE TABLE IF NOT EXISTS quick_replies(id TEXT PRIMARY KEY, position INTEGER NOT NULL, shortcut TEXT NOT NULL, body TEXT NOT NULL)`

// migrateQuickReplies añade la tabla sin tocar bases anteriores ni su versión.
func (s *Store) migrateQuickReplies() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(quickRepliesSchema)
	return err
}

// ValidQuickReplyID acepta solo los identificadores hexadecimales que genera el sidecar.
func ValidQuickReplyID(id string) bool {
	if len(id) != 32 {
		return false
	}
	for i := 0; i < len(id); i++ {
		c := id[i]
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}

// ValidQuickReplyShortcut exige de 1 a 32 letras, números, guion o guion bajo.
func ValidQuickReplyShortcut(shortcut string) bool {
	if !utf8.ValidString(shortcut) {
		return false
	}
	count := 0
	for _, r := range shortcut {
		count++
		if count > MaxQuickReplyShortcut {
			return false
		}
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '-' && r != '_' {
			return false
		}
	}
	return count > 0
}

// ValidQuickReplyText exige texto visible y como máximo 4000 caracteres.
func ValidQuickReplyText(text string) bool {
	return utf8.ValidString(text) &&
		strings.TrimSpace(text) != "" &&
		utf8.RuneCountInString(text) <= MaxQuickReplyText
}

func newQuickReplyID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(b[:]), nil
}

// ListQuickReplies devuelve las frases en el orden elegido por la persona.
func (s *Store) ListQuickReplies() ([]QuickReply, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT id,shortcut,body FROM quick_replies ORDER BY position ASC,rowid ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []QuickReply{}
	for rows.Next() {
		var item QuickReply
		if err = rows.Scan(&item.ID, &item.Shortcut, &item.Text); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

// SaveQuickReply crea o actualiza una frase sin admitir atajos repetidos.
func (s *Store) SaveQuickReply(in QuickReplyInput) (QuickReply, error) {
	if !ValidQuickReplyShortcut(in.Shortcut) ||
		!ValidQuickReplyText(in.Text) ||
		(in.ID != "" && !ValidQuickReplyID(in.ID)) {
		return QuickReply{}, ErrQuickReplyInvalid
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return QuickReply{}, err
	}
	defer tx.Rollback()
	if err = quickReplyShortcutFree(tx, in.ID, in.Shortcut); err != nil {
		return QuickReply{}, err
	}
	if in.ID == "" {
		var count int
		if err = tx.QueryRow(`SELECT COUNT(*) FROM quick_replies`).Scan(&count); err != nil {
			return QuickReply{}, err
		}
		if count >= MaxQuickReplies {
			return QuickReply{}, ErrQuickReplyLimit
		}
		id := ""
		for {
			if id, err = newQuickReplyID(); err != nil {
				return QuickReply{}, err
			}
			var exists int
			err = tx.QueryRow(`SELECT 1 FROM quick_replies WHERE id=?`, id).Scan(&exists)
			if errors.Is(err, sql.ErrNoRows) {
				break
			}
			if err != nil {
				return QuickReply{}, err
			}
		}
		var position int64
		if err = tx.QueryRow(`SELECT COALESCE(MAX(position),-1)+1 FROM quick_replies`).Scan(&position); err != nil {
			return QuickReply{}, err
		}
		if _, err = tx.Exec(
			`INSERT INTO quick_replies(id,position,shortcut,body) VALUES(?,?,?,?)`,
			id, position, in.Shortcut, in.Text,
		); err != nil {
			return QuickReply{}, err
		}
		if err = quickRepliesWithinLimit(tx); err != nil {
			return QuickReply{}, err
		}
		if err = tx.Commit(); err != nil {
			return QuickReply{}, err
		}
		return QuickReply{ID: id, Shortcut: in.Shortcut, Text: in.Text}, nil
	}
	result, err := tx.Exec(
		`UPDATE quick_replies SET shortcut=?,body=? WHERE id=?`,
		in.Shortcut, in.Text, in.ID,
	)
	if err != nil {
		return QuickReply{}, err
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return QuickReply{}, err
	}
	if affected == 0 {
		return QuickReply{}, ErrQuickReplyInvalid
	}
	if err = quickRepliesWithinLimit(tx); err != nil {
		return QuickReply{}, err
	}
	if err = tx.Commit(); err != nil {
		return QuickReply{}, err
	}
	return QuickReply{ID: in.ID, Shortcut: in.Shortcut, Text: in.Text}, nil
}

// quickRepliesWithinLimit mide el JSON real de la respuesta dentro de la transacción.
func quickRepliesWithinLimit(tx *sql.Tx) error {
	rows, err := tx.Query(`SELECT id,shortcut,body FROM quick_replies`)
	if err != nil {
		return err
	}
	defer rows.Close()
	items := make([]QuickReply, 0, 32)
	for rows.Next() {
		var item QuickReply
		if err = rows.Scan(&item.ID, &item.Shortcut, &item.Text); err != nil {
			return err
		}
		items = append(items, item)
	}
	if err = rows.Err(); err != nil {
		return err
	}
	rows.Close()
	raw, err := json.Marshal(struct {
		Items []QuickReply `json:"items"`
	}{Items: items})
	if err != nil {
		return err
	}
	if len(raw) > MaxQuickReplyJSONBytes {
		return ErrQuickReplyFull
	}
	return nil
}

func quickReplyShortcutFree(tx *sql.Tx, id, shortcut string) error {
	rows, err := tx.Query(`SELECT id,shortcut FROM quick_replies WHERE id<>?`, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	want := folded(shortcut)
	for rows.Next() {
		var otherID, other string
		if err = rows.Scan(&otherID, &other); err != nil {
			return err
		}
		if folded(other) == want {
			return ErrQuickReplyDuplicate
		}
	}
	return rows.Err()
}

// DeleteQuickReply borra una frase por identificador.
func (s *Store) DeleteQuickReply(id string) error {
	if !ValidQuickReplyID(id) {
		return ErrQuickReplyInvalid
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`DELETE FROM quick_replies WHERE id=?`, id)
	return err
}

// OrderQuickReplies asigna las posiciones indicadas; deben ser todas las frases.
func (s *Store) OrderQuickReplies(ids []string) error {
	if len(ids) > MaxQuickReplies {
		return ErrQuickReplyInvalid
	}
	seen := make(map[string]bool, len(ids))
	for _, id := range ids {
		if !ValidQuickReplyID(id) || seen[id] {
			return ErrQuickReplyInvalid
		}
		seen[id] = true
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	rows, err := tx.Query(`SELECT id FROM quick_replies`)
	if err != nil {
		return err
	}
	existing := make(map[string]bool)
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		existing[id] = true
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	if len(existing) != len(ids) {
		return ErrQuickReplyInvalid
	}
	for id := range existing {
		if !seen[id] {
			return ErrQuickReplyInvalid
		}
	}
	for position, id := range ids {
		if _, err = tx.Exec(`UPDATE quick_replies SET position=? WHERE id=?`, position, id); err != nil {
			return err
		}
	}
	return tx.Commit()
}
