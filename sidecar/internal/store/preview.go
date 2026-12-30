package store

import (
	"database/sql"
	"encoding/json"
	"strings"
)

const (
	// StalePreview es la etiqueta genérica guardada por versiones anteriores.
	StalePreview = "Mensaje"
	// LegacyUnsupportedPreview es la frase que guardaban versiones anteriores.
	LegacyUnsupportedPreview = "Mensaje no compatible"
	// UnsupportedPreview se muestra cuando el mensaje guardado no tiene un tipo reconocible.
	UnsupportedPreview = "Ábrelo en tu teléfono para verlo"
	// ViewOncePreview identifica un «ver una vez» sin contenido en este equipo.
	ViewOncePreview = "Visualización única"
)

// DisplayPreview traduce la frase antigua sin tocar la base de datos.
func DisplayPreview(preview string) string {
	if preview == LegacyUnsupportedPreview {
		return UnsupportedPreview
	}
	return preview
}

func shortPreview(text string) string {
	r := []rune(strings.TrimSpace(text))
	if len(r) > 120 {
		r = r[:120]
	}
	return string(r)
}

func shortSenderName(name string) string {
	return shortPreview(CleanName(name))
}

// ApplyLastMetadata completa los campos opcionales de Last desde un mensaje.
func ApplyLastMetadata(l *Last, m Message, group bool) {
	if l == nil {
		return
	}
	l.Kind = m.Kind
	if m.Kind == "audio" || m.Kind == "voice" || m.Kind == "video" {
		if m.Media != nil {
			d := m.Media.Duration
			l.Duration = &d
		} else {
			l.Duration = nil
		}
	} else {
		l.Duration = nil
	}
	if group && !m.FromMe {
		l.SenderName = shortSenderName(m.SenderName)
	} else {
		l.SenderName = ""
	}
}

// KindLabel devuelve la etiqueta visible de un tipo de mensaje guardado.
func KindLabel(kind string) string {
	switch kind {
	case "waiting":
		return "Esperando el mensaje"
	case "image":
		return "📷 Foto"
	case "video":
		return "📹 Vídeo"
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

// richPreviewText devuelve la pregunta, el nombre del lugar o el nombre del
// contacto de un mensaje con datos; vacío si el mensaje no los trae.
func richPreviewText(m *Message) string {
	switch m.Kind {
	case "poll":
		if m.Poll != nil {
			return m.Poll.Question
		}
	case "location":
		if m.Location != nil {
			return m.Location.Name
		}
	case "contact":
		for _, card := range m.Contacts {
			if strings.TrimSpace(card.Name) != "" {
				return card.Name
			}
		}
	}
	return ""
}

// PreviewMessage recalcula la vista previa a partir del mensaje guardado.
func PreviewMessage(m Message) string {
	if m.Kind == "deleted" {
		return "Mensaje eliminado"
	}
	if m.ViewOnce {
		return ViewOncePreview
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
	if text := richPreviewText(&m); text != "" {
		return shortPreview(text)
	}
	return KindLabel(m.Kind)
}

func sameDuration(a, b *uint32) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == *b
}

func (s *Store) repairLast(c *Chat) bool {
	return s.repairLastFrom(s.db, c)
}

func (s *Store) repairLastFrom(db *sql.DB, c *Chat) bool {
	if c.Last == nil || c.Last.ID == "" {
		return false
	}
	stale := c.Last.Preview == StalePreview
	missing := c.Last.Kind == ""
	if !stale && !missing {
		return false
	}
	var data []byte
	var m Message
	err := db.QueryRow("SELECT data FROM messages WHERE chat_jid=COALESCE((SELECT pn FROM chat_aliases WHERE lid=?),?) AND id=?", c.JID, c.JID, c.Last.ID).Scan(&data)
	if err == nil {
		err = json.Unmarshal(data, &m)
	}
	if err != nil {
		return false
	}
	changed := false
	if stale {
		if next := PreviewMessage(m); next != c.Last.Preview {
			c.Last.Preview = next
			changed = true
		}
	}
	if missing {
		beforeKind, beforeSender, beforeDuration := c.Last.Kind, c.Last.SenderName, c.Last.Duration
		ApplyLastMetadata(c.Last, m, strings.HasSuffix(c.JID, "@g.us") || c.Kind == "group")
		if c.Last.Kind != beforeKind || c.Last.SenderName != beforeSender || !sameDuration(c.Last.Duration, beforeDuration) {
			changed = true
		}
	}
	return changed
}

// repairAllPreviews corrige al arrancar las vistas previas y metadatos antiguos
// que aún tengan mensaje guardado.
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
		if json.Unmarshal(b, &c) != nil || c.Last == nil {
			continue
		}
		c.Last.ID = id
		if c.Last.ID == "" || (c.Last.Preview != StalePreview && c.Last.Kind != "") {
			continue
		}
		pending = append(pending, c)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	for i := range pending {
		c := pending[i]
		if s.repairLast(&c) {
			if err = s.put(c); err != nil {
				return err
			}
		}
	}
	return nil
}
