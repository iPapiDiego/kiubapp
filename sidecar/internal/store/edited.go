package store

// UpdateEdited aplica una edición sobre la fila vigente, con el cerrojo puesto:
// solo texto, pie, menciones, tarjeta de enlace y la marca. Lo que llegó mientras
// tanto (reacciones, destacado, estado) no se pisa y lo eliminado no revive.
func (s *Store) UpdateEdited(edit Message) (Message, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	m, err := s.getMessage(edit.ChatJID, edit.ID)
	if err != nil || m.Kind == "deleted" {
		return m, err
	}
	m.Text, m.Caption, m.Mentions = edit.Text, edit.Caption, edit.Mentions
	if edit.Link == nil {
		m.Link = nil
	}
	m.Edited = true
	data, err := marshalStoredMessage(m)
	if err != nil {
		return m, err
	}
	_, err = s.db.Exec(`UPDATE messages SET data=? WHERE chat_jid=? AND id=?`, data, m.ChatJID, m.ID)
	return m, err
}
