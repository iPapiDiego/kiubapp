package store

import "time"

// muteForeverAfter separa un silencio temporal de uno sin fin (WhatsApp usa fechas muy lejanas).
const muteForeverAfter = 10 * 365 * 24 * time.Hour

// SetMute guarda el silencio y su fin en segundos Unix; until 0 o negativo significa siempre.
func (c *Chat) SetMute(muted bool, until int64) {
	if !muted || until < 0 || until > time.Now().Add(muteForeverAfter).Unix() {
		until = 0
	}
	c.Muted, c.MutedUntil = muted, until
	c.expireMute(time.Now())
}

// expireMute trata como no silenciado un chat cuyo plazo ya pasó.
func (c *Chat) expireMute(now time.Time) {
	if c.Muted && c.MutedUntil > 0 && c.MutedUntil <= now.Unix() {
		c.Muted = false
	}
	if !c.Muted {
		c.MutedUntil = 0
	}
}

// mergeMute conserva el silencio más largo de dos filas del mismo chat.
func mergeMute(target *Chat, source Chat) {
	switch {
	case !source.Muted:
	case !target.Muted:
		target.Muted, target.MutedUntil = true, source.MutedUntil
	case target.MutedUntil == 0 || source.MutedUntil == 0:
		target.MutedUntil = 0
	default:
		target.MutedUntil = max(target.MutedUntil, source.MutedUntil)
	}
}

// ExpiredMutes devuelve los chats que aún figuran silenciados con el plazo vencido.
func (s *Store) ExpiredMutes(now time.Time) ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT jid FROM chats WHERE json_extract(data,'$.muted')=1
AND json_extract(data,'$.muted_until')>0 AND json_extract(data,'$.muted_until')<=?`, now.Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// NextMuteExpiry devuelve el próximo vencimiento posterior a now, o 0 si no hay.
func (s *Store) NextMuteExpiry(now time.Time) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var next int64
	err := s.db.QueryRow(`SELECT COALESCE(MIN(json_extract(data,'$.muted_until')),0) FROM chats
WHERE json_extract(data,'$.muted')=1 AND json_extract(data,'$.muted_until')>?`, now.Unix()).Scan(&next)
	return next, err
}
