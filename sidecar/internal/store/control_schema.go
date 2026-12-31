package store

// migrateControls añade las marcas y los controles sin alterar datos anteriores.
func (s *Store) migrateControls() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	_, err = tx.Exec(`CREATE TABLE IF NOT EXISTS pending_controls (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, chat_jid TEXT NOT NULL, message_id TEXT NOT NULL,
      actor TEXT NOT NULL, actor_alt TEXT NOT NULL, from_me INTEGER NOT NULL,
      kind TEXT NOT NULL, event_time INTEGER NOT NULL, received_at INTEGER NOT NULL,
      admin INTEGER NOT NULL DEFAULT 0, content BLOB);
      CREATE INDEX IF NOT EXISTS pending_controls_target ON pending_controls(chat_jid,message_id);
      CREATE INDEX IF NOT EXISTS pending_controls_age ON pending_controls(received_at,seq);
      CREATE TABLE IF NOT EXISTS cleared_chats(chat_jid TEXT PRIMARY KEY, before_ts INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS read_cursors(chat_jid TEXT PRIMARY KEY, timestamp INTEGER NOT NULL, message_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS read_cursor_ids(chat_jid TEXT NOT NULL, message_id TEXT NOT NULL, PRIMARY KEY(chat_jid,message_id));
      CREATE TABLE IF NOT EXISTS pending_receipts(chat_jid TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY(chat_jid,id));
      CREATE TABLE IF NOT EXISTS early_reads(chat_jid TEXT NOT NULL,id TEXT NOT NULL,received_at INTEGER NOT NULL,PRIMARY KEY(chat_jid,id));
      CREATE TABLE IF NOT EXISTS control_session(id INTEGER PRIMARY KEY CHECK(id=1), epoch INTEGER NOT NULL);
      INSERT OR IGNORE INTO control_session(id,epoch) VALUES(1,0);
      CREATE TABLE IF NOT EXISTS control_epochs(chat_jid TEXT PRIMARY KEY, epoch INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS edit_versions(chat_jid TEXT NOT NULL, message_id TEXT NOT NULL,
        event_time INTEGER NOT NULL, PRIMARY KEY(chat_jid,message_id));`)
	if err != nil {
		return err
	}
	return tx.Commit()
}
