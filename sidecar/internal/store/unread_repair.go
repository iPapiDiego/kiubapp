package store

import "context"

// repairOldUnread corrige una sola vez contadores antiguos en una transacción.
func (s *Store) repairOldUnread(ctx context.Context) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var done int
	if err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM app_metadata WHERE key='unread_repair_v1')`).Scan(&done); err != nil {
		return err
	}
	if done != 0 {
		return nil
	}
	// message_order permite buscar el último propio y los entrantes posteriores por chat.
	_, err = tx.ExecContext(ctx, `WITH candidates AS MATERIALIZED (
 SELECT jid, CAST(json_extract(data,'$.unread') AS INTEGER) AS unread,
 (SELECT timestamp FROM messages m WHERE m.chat_jid=chats.jid
 AND COALESCE(json_extract(m.data,'$.from_me'),0)=1
 AND COALESCE(json_extract(m.data,'$.kind'),'') NOT IN ('deleted','system','waiting')
 ORDER BY timestamp DESC LIMIT 1) AS own_ts
 FROM chats WHERE COALESCE(json_extract(data,'$.unread'),0)>1
 ), corrected AS MATERIALIZED (
 SELECT jid, unread, (SELECT COUNT(*) FROM messages m WHERE m.chat_jid=c.jid
 AND m.timestamp>c.own_ts AND `+unreadPredicate+`) AS remaining
 FROM candidates c WHERE own_ts IS NOT NULL AND EXISTS (
 SELECT 1 FROM messages m WHERE m.chat_jid=c.jid AND m.timestamp<=c.own_ts AND `+unreadPredicate+`)
 )
 UPDATE chats SET data=json_set(data,'$.unread',(SELECT remaining FROM corrected WHERE corrected.jid=chats.jid))
 WHERE jid IN (SELECT jid FROM corrected WHERE remaining<unread)`)
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO app_metadata(key,value) VALUES('unread_repair_v1','1')`); err != nil {
		return err
	}
	return tx.Commit()
}
