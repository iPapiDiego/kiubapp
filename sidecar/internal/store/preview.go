package store

import (
	"database/sql"
	"encoding/json"
	"strings"
)

const (
	// StalePreview es la etiqueta genérica guardada por versiones anteriores.
	StalePreview = "Mensaje"
	// UnsupportedPreview se muestra cuando el mensaje guardado no tiene un tipo reconocible.
	UnsupportedPreview = "Mensaje no compatible"
)

func shortPreview(text string) string {
	r := []rune(strings.TrimSpace(text))
	if len(r) > 120 {
		r = r[:120]
	}
	return string(r)
}

// KindLabel devuelve la etiqueta visible de un tipo de mensaje guardado.
func KindLabel(kind string) string {
	switch kind {
	case "image":
		return "📷 Foto"
	case "video":
		return "📹 Video"
	case "audio":
		return "🎵 Audio"
	case "voice":
		return "🎤 Nota de voz"
	case "document":
		return "📄 Documento"
	case "sticker":
		return "Sticker"
	case "contact":
		return "Contacto"
	case "location":
		return "Ubicación"
	case "live_location":
		return "Ubicación en vivo"
	case "poll":
		return "Encuesta"
	case "group_invite":
		return "Invitación a grupo"
	case "ptv":
		return "Videomensaje"
	case "product":
		return "Producto"
	case "order":
		return "Pedido"
	case "newsletter_invite":
		return "Invitación a canal"
	case "event":
		return "Evento"
	default:
		return UnsupportedPreview
	}
}

// PreviewMessage recalcula la vista previa a partir del mensaje guardado.
func PreviewMessage(m Message) string {
	if m.Kind == "deleted" {
		return "Mensaje eliminado"
	}
	if m.Text != nil {
		if text := shortPreview(*m.Text); text != "" {
			return text
		}
	}
	if m.Caption != nil {
		if text := shortPreview(*m.Caption); text != "" {
			return text
		}
	}
	return KindLabel(m.Kind)
}

func (s *Store) repairPreview(c *Chat) bool {
	return s.repairPreviewFrom(s.db, c)
}

func (s *Store) repairPreviewFrom(db *sql.DB, c *Chat) bool {
	if c.Last == nil || c.Last.Preview != StalePreview || c.Last.ID == "" {
		return false
	}
	var data []byte
	var m Message
	err := db.QueryRow("SELECT data FROM messages WHERE chat_jid=? AND id=?", c.JID, c.Last.ID).Scan(&data)
	if err == nil {
		err = json.Unmarshal(data, &m)
	}
	if err != nil {
		return false
	}
	next := PreviewMessage(m)
	if next == c.Last.Preview {
		return false
	}
	c.Last.Preview = next
	return true
}

// repairAllPreviews corrige al arrancar las vistas previas antiguas que aún tengan mensaje guardado.
func (s *Store) repairAllPreviews() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT c.data, COALESCE((SELECT lm.id FROM last_message lm WHERE lm.jid=c.jid),'') FROM chats c`)
	if err != nil {
		return err
	}
	var pending []Chat
	for rows.Next() {
		var b []byte
		var id string
		var c Chat
		if err = rows.Scan(&b, &id); err != nil {
			rows.Close()
			return err
		}
		if json.Unmarshal(b, &c) != nil || c.Last == nil || c.Last.Preview != StalePreview {
			continue
		}
		c.Last.ID = id
		pending = append(pending, c)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	for i := range pending {
		c := pending[i]
		if s.repairPreview(&c) {
			if err = s.put(c); err != nil {
				return err
			}
		}
	}
	return nil
}
