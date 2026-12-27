package store

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
)

const (
	// MaxSavedStickers y MaxRecentStickers acotan las listas de la biblioteca.
	MaxSavedStickers  = 100
	MaxRecentStickers = 40
)

// ErrStickerNotFound indica que el sticker no está en la biblioteca local.
var ErrStickerNotFound = errors.New("sticker not found")

// Sticker describe un sticker guardado o reciente sin exponer sus bytes.
type Sticker struct {
	ID       string `json:"id"`
	Width    uint32 `json:"width"`
	Height   uint32 `json:"height"`
	Animated bool   `json:"animated"`
	Saved    bool   `json:"saved"`
}

// ValidStickerID acepta solo SHA-256 en hexadecimal minúscula de 64 caracteres.
func ValidStickerID(id string) bool {
	if len(id) != 64 {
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

// StickerID calcula el identificador contenido-dirección de un WebP.
func StickerID(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// PutSticker guarda o actualiza un sticker; conserva saved si ya lo estaba.
func (s *Store) PutSticker(data []byte, width, height uint32, animated, saved bool, usedAt int64) (Sticker, error) {
	id := StickerID(data)
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.db.Exec(`INSERT INTO sticker_library(id,data,width,height,animated,saved,used_at) VALUES(?,?,?,?,?,?,?)
 ON CONFLICT(id) DO UPDATE SET saved=MAX(sticker_library.saved,excluded.saved), used_at=MAX(sticker_library.used_at,excluded.used_at)`,
		id, data, width, height, boolInt(animated), boolInt(saved), usedAt); err != nil {
		return Sticker{}, err
	}
	var finalSaved bool
	if err := s.db.QueryRow(`SELECT saved FROM sticker_library WHERE id=?`, id).Scan(&finalSaved); err != nil {
		return Sticker{}, err
	}
	if err := s.pruneStickerLibraryLocked(); err != nil {
		return Sticker{}, err
	}
	return Sticker{ID: id, Width: width, Height: height, Animated: animated, Saved: finalSaved}, nil
}

// protectedStickerIDs devuelve los ids que necesita un envío de sticker pendiente
// o fallido; se llama con s.mu tomado. Solo recorre la lista pequeña de envíos,
// nunca el historial completo.
func (s *Store) protectedStickerIDs() (map[string]bool, error) {
	protected := map[string]bool{}
	rows, err := s.db.Query(`SELECT m.data FROM sticker_pending p CROSS JOIN messages m ON m.chat_jid=p.chat_jid AND m.id=p.message_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var data []byte
		if err = rows.Scan(&data); err != nil {
			return nil, err
		}
		var stored storedMessage
		if json.Unmarshal(data, &stored) != nil || len(stored.RetryPayload) == 0 {
			continue
		}
		var stub waE2E.Message
		if proto.Unmarshal(stored.RetryPayload, &stub) != nil {
			continue
		}
		if raw := stub.GetStickerMessage().GetFileSHA256(); len(raw) == 32 {
			protected[hex.EncodeToString(raw)] = true
		}
	}
	return protected, rows.Err()
}

// pruneStickerLibraryLocked conserva guardados, los 40 recientes y los que
// necesita un envío pendiente o fallido. Se llama con s.mu tomado.
func (s *Store) pruneStickerLibraryLocked() error {
	protected, err := s.protectedStickerIDs()
	if err != nil {
		return err
	}
	rows, err := s.db.Query(`SELECT id FROM sticker_library WHERE saved=0 AND id NOT IN (SELECT id FROM sticker_library WHERE used_at>0 ORDER BY used_at DESC, id ASC LIMIT ?)`, MaxRecentStickers)
	if err != nil {
		return err
	}
	var doomed []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		if !protected[id] {
			doomed = append(doomed, id)
		}
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return err
	}
	if err = rows.Close(); err != nil {
		return err
	}
	for _, id := range doomed {
		if _, err = s.db.Exec(`DELETE FROM sticker_library WHERE id=? AND saved=0`, id); err != nil {
			return err
		}
	}
	return nil
}

// pruneStickerLibrary limpia lo acumulado al abrir la base.
func (s *Store) pruneStickerLibrary() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.pruneStickerLibraryLocked()
}

// GetSticker devuelve los bytes y metadatos de un sticker de la biblioteca.
func (s *Store) GetSticker(id string) ([]byte, Sticker, error) {
	if !ValidStickerID(id) {
		return nil, Sticker{}, ErrStickerNotFound
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	var data []byte
	var st Sticker
	var animated, saved int
	err := s.db.QueryRow(`SELECT data,width,height,animated,saved FROM sticker_library WHERE id=?`, id).Scan(&data, &st.Width, &st.Height, &animated, &saved)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, Sticker{}, ErrStickerNotFound
	}
	if err != nil {
		return nil, Sticker{}, err
	}
	st.ID, st.Animated, st.Saved = id, animated != 0, saved != 0
	return data, st, nil
}

// SetStickerSaved marca o desmarca un sticker de la biblioteca.
func (s *Store) SetStickerSaved(id string, saved bool) error {
	if !ValidStickerID(id) {
		return ErrStickerNotFound
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	result, err := s.db.Exec(`UPDATE sticker_library SET saved=? WHERE id=?`, boolInt(saved), id)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrStickerNotFound
	}
	return nil
}

// TouchSticker actualiza el último uso de un sticker existente.
func (s *Store) TouchSticker(id string, usedAt int64) error {
	if !ValidStickerID(id) {
		return ErrStickerNotFound
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	result, err := s.db.Exec(`UPDATE sticker_library SET used_at=? WHERE id=?`, usedAt, id)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrStickerNotFound
	}
	return nil
}

// ListStickers devuelve hasta 100 guardados y 40 recientes.
func (s *Store) ListStickers() ([]Sticker, []Sticker, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	saved, err := s.queryStickers(`SELECT id,width,height,animated,saved FROM sticker_library WHERE saved=1 ORDER BY used_at DESC, id ASC LIMIT ?`, MaxSavedStickers)
	if err != nil {
		return nil, nil, err
	}
	recent, err := s.queryStickers(`SELECT id,width,height,animated,saved FROM sticker_library WHERE used_at>0 ORDER BY used_at DESC, id ASC LIMIT ?`, MaxRecentStickers)
	if err != nil {
		return nil, nil, err
	}
	return saved, recent, nil
}

func (s *Store) queryStickers(query string, limit int) ([]Sticker, error) {
	rows, err := s.db.Query(query, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Sticker{}
	for rows.Next() {
		var st Sticker
		var animated, saved int
		if err = rows.Scan(&st.ID, &st.Width, &st.Height, &animated, &saved); err != nil {
			return nil, err
		}
		st.Animated, st.Saved = animated != 0, saved != 0
		out = append(out, st)
	}
	return out, rows.Err()
}
