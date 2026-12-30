package store

import (
	"encoding/json"
	"math"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

// Topes por runas de los campos que controla un tercero. Sin ellos un solo
// mensaje puede superar la línea NDJSON de 1 MiB y dejar su chat sin abrir.
const (
	MaxNameRunes     = 200
	MaxFileNameRunes = 255
	MaxMIMERunes     = 128
	MaxIDRunes       = 256
	MaxTextRunes     = 65536
	maxPreviewRunes  = 120
	maxExtRunes      = 16
	// MaxEmojiBytes descarta reacciones que no son un emoji.
	MaxEmojiBytes = 64
	// maxReactions cuenta emojis distintos: cada entrada agrega a sus autores.
	maxReactions = 2000
	// pageBytes deja margen bajo la línea NDJSON para el resto de la respuesta.
	pageBytes = 900000
)

// ClipRunes corta s a n runas sin partir caracteres.
func ClipRunes(s string, n int) string {
	if len(s) <= n || utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}

// ClipFileName acorta el nombre conservando una extensión razonable.
func ClipFileName(name string) string {
	if utf8.RuneCountInString(name) <= MaxFileNameRunes {
		return name
	}
	ext := filepath.Ext(name)
	if utf8.RuneCountInString(ext) > maxExtRunes {
		ext = ""
	}
	return ClipRunes(name[:len(name)-len(ext)], MaxFileNameRunes-utf8.RuneCountInString(ext)) + ext
}

func clipText(s *string) {
	if s != nil {
		*s = ClipRunes(*s, MaxTextRunes)
	}
}

func (m *Media) clamp() {
	if m != nil {
		m.MIME = ClipRunes(m.MIME, MaxMIMERunes)
		m.FileName = ClipFileName(m.FileName)
	}
}

// Clamp acota el mensaje al entrar y al leer filas guardadas antes de los topes.
func (m *Message) Clamp() {
	m.SenderName = ClipRunes(m.SenderName, MaxNameRunes)
	clipText(m.Text)
	clipText(m.Caption)
	m.Media.clamp()
	m.Link.clamp()
	if q := m.Quoted; q != nil {
		q.ID = ClipRunes(q.ID, MaxIDRunes)
		q.SenderName = ClipRunes(q.SenderName, MaxNameRunes)
		q.Preview = ClipRunes(DisplayPreview(q.Preview), maxPreviewRunes)
	}
	m.Reactions = clampReactions(m.Reactions)
	if len(m.Mentions) > maxMentions {
		m.Mentions = m.Mentions[:maxMentions]
	}
	m.clampRich()
}

// ClampBytesUTF8 recorta un texto a n bytes sin partir caracteres.
func ClampBytesUTF8(s string, n int) string {
	if len(s) <= n {
		return s
	}
	var b strings.Builder
	for _, r := range s {
		if b.Len()+utf8.RuneLen(r) > n {
			break
		}
		b.WriteRune(r)
	}
	return b.String()
}

func (m *Message) clampRich() {
	if p := m.Poll; p != nil {
		p.Question = ClipRunes(p.Question, 255)
		if len(p.Options) > 12 {
			p.Options = p.Options[:12]
		}
		for i := range p.Options {
			opt := &p.Options[i]
			if utf8.RuneCountInString(opt.Name) > 100 {
				if opt.Hash == "" {
					opt.Hash = HashOptionName(opt.Name)
				}
				opt.Name = ClipRunes(opt.Name, 100)
			}
			if !ValidStickerID(opt.Hash) {
				opt.Hash = ""
			}
			if opt.Votes < 0 {
				opt.Votes = 0
			}
		}
		if p.Voters < 0 {
			p.Voters = 0
		}
	}
	if loc := m.Location; loc != nil {
		if math.IsNaN(loc.Latitude) || math.IsNaN(loc.Longitude) || math.IsInf(loc.Latitude, 0) || math.IsInf(loc.Longitude, 0) ||
			loc.Latitude < -90 || loc.Latitude > 90 || loc.Longitude < -180 || loc.Longitude > 180 {
			m.Location = nil
		} else {
			loc.Name = ClampBytesUTF8(loc.Name, 400)
			loc.Address = ClampBytesUTF8(loc.Address, 400)
		}
	}
	if m.Contacts != nil {
		if len(m.Contacts) > 20 {
			m.Contacts = m.Contacts[:20]
		}
		for i := range m.Contacts {
			card := &m.Contacts[i]
			card.Name = ClipRunes(card.Name, 128)
			if len(card.Phones) > 5 {
				card.Phones = card.Phones[:5]
			}
			if card.Phones == nil {
				card.Phones = []ContactPhone{}
			}
			for j := range card.Phones {
				phone := &card.Phones[j]
				phone.Number = ClampBytesUTF8(phone.Number, 64)
				if len(phone.WaID) < 8 || len(phone.WaID) > 15 || !allDigits(phone.WaID) {
					phone.WaID = ""
				}
			}
		}
	}
}

func allDigits(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

// maxMentions cubre un grupo entero.
const maxMentions = 1024

func clampReactions(list []Reaction) []Reaction {
	if list == nil {
		return nil
	}
	out := list[:0]
	for _, r := range list {
		if len(r.Emoji) <= MaxEmojiBytes {
			out = append(out, r)
		}
	}
	return capReactions(out, maxReactions)
}

// capReactions deja como máximo n entradas sin perder la propia.
func capReactions(list []Reaction, n int) []Reaction {
	if len(list) <= n {
		return list
	}
	for _, r := range list[n:] {
		if r.FromMe {
			list[n-1] = r
			break
		}
	}
	return list[:n]
}

// encodeForReply serializa un mensaje para responder. Si no cabe en la línea,
// recorta reacciones solo en la copia que se envía; lo guardado no cambia.
func encodeForReply(m *Message) ([]byte, error) {
	b, err := json.Marshal(m)
	for err == nil && len(b) > pageBytes && len(m.Reactions) > 1 {
		m.Reactions = capReactions(append([]Reaction(nil), m.Reactions...), len(m.Reactions)/2)
		b, err = json.Marshal(m)
	}
	return b, err
}

func (i *StatusItem) clamp() {
	clipText(i.Text)
	i.Media.clamp()
}

func (c *Chat) clamp() {
	c.Name = ClipRunes(c.Name, MaxNameRunes)
	if c.Last != nil {
		c.Last.Preview = ClipRunes(DisplayPreview(c.Last.Preview), maxPreviewRunes)
	}
}
