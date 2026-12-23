package store

import "time"

// Único punto que sincroniza Chat.Last.Status con su mensaje. lastMu cubre el
// cambio y su emisión para que dos chat_upsert no salgan en orden inverso; emit
// solo se llama si la fila cambió.

// statusAdvances replica las transiciones de UpdateMessageStatus; además admite
// failed -> pending, que es un reintento.
func statusAdvances(current *string, next string) bool {
	if current == nil {
		return true
	}
	switch next {
	case "pending":
		return *current == "failed"
	case "sent", "failed":
		return *current == "pending"
	case "delivered":
		return *current == "pending" || *current == "sent" || *current == "failed"
	case "read":
		return *current != "read" && *current != "played"
	}
	return false
}

// KeepStatus impide que una fila del historial haga retroceder el estado de la
// misma fila ya guardada.
func KeepStatus(candidate, current *Last) {
	if candidate == nil || current == nil || current.ID != candidate.ID || current.Status == nil {
		return
	}
	if candidate.Status == nil || !statusAdvances(current.Status, *candidate.Status) {
		candidate.Status = current.Status
	}
}

// SyncLast copia a la fila el estado del mensaje id si la fila apunta a él.
// fallback es el estado de un recibo cuyo mensaje no está guardado.
func (s *Store) SyncLast(chat, id, fallback string, emit func(Chat)) {
	s.lastMu.Lock()
	defer s.lastMu.Unlock()
	if c, changed := s.syncLast(chat, id, fallback); changed {
		emit(c)
	}
}

func (s *Store) syncLast(chat, id, fallback string) (Chat, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, err := s.get(chat)
	if err != nil || c.Last == nil || c.Last.ID != id || !c.Last.FromMe {
		return c, false
	}
	next := fallback
	if m, err := s.getMessage(chat, id); err == nil && m.Status != nil {
		next = *m.Status
	}
	if next == "" || !statusAdvances(c.Last.Status, next) {
		return c, false
	}
	c.Last.Status = &next
	return c, s.put(c) == nil
}

// AdoptLast pone en la fila un envío propio ya guardado, si es el mismo mensaje
// o no hay uno más reciente. El texto o pie del mensaje es la vista previa.
func (s *Store) AdoptLast(m Message, emit func(Chat)) {
	s.lastMu.Lock()
	defer s.lastMu.Unlock()
	changed := false
	c, err := s.Update(m.ChatJID, func(c *Chat) {
		if stored, err := s.getMessage(m.ChatJID, m.ID); err == nil {
			m = stored
		}
		same := c.Last != nil && c.Last.ID == m.ID
		if !same && c.Last != nil && c.Last.Timestamp > m.Timestamp {
			return
		}
		last := &Last{ID: m.ID, Preview: PreviewMessage(m), FromMe: true, Timestamp: m.Timestamp, Status: m.Status}
		ApplyLastMetadata(last, m, false)
		if same {
			KeepStatus(last, c.Last)
		} else {
			c.LocalActivity = time.Now().Unix()
		}
		c.Last, changed = last, true
	})
	if err == nil && changed {
		emit(c)
	}
}

// RepairPending se llama al arrancar, cuando no hay ningún envío en curso: los
// mensajes pending pasan a failed y las filas atascadas toman el estado real.
func (s *Store) RepairPending() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.db.Exec(`CREATE INDEX IF NOT EXISTS messages_pending ON messages(chat_jid,id) WHERE json_extract(data,'$.status')='pending'`); err != nil {
		return err
	}
	if _, err := s.db.Exec(`UPDATE messages SET data=json_set(data,'$.status','failed') WHERE json_extract(data,'$.status')='pending' AND json_extract(data,'$.from_me')=1`); err != nil {
		return err
	}
	stuck, err := s.pendingRows()
	if err != nil {
		return err
	}
	for _, jid := range stuck {
		c, err := s.get(jid)
		if err != nil || c.Last == nil {
			continue
		}
		next := "failed"
		if m, err := s.getMessage(jid, c.Last.ID); err == nil && m.Status != nil {
			next = *m.Status
		}
		c.Last.Status = &next
		if err := s.put(c); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) pendingRows() ([]string, error) {
	rows, err := s.db.Query(`SELECT jid FROM chats WHERE json_extract(data,'$.last.status')='pending'`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var jid string
		if err := rows.Scan(&jid); err != nil {
			return nil, err
		}
		out = append(out, jid)
	}
	return out, rows.Err()
}
