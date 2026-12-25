package store

import (
	"encoding/json"
	"time"
)

// NameLookupTTL es cuánto se recuerda que ya se preguntó el nombre de un chat.
const NameLookupTTL = 7 * 24 * time.Hour

const nameLookupKey = "name_lookups"

func freshLookups(raw string, now time.Time) map[string]int64 {
	saved, fresh := map[string]int64{}, map[string]int64{}
	_ = json.Unmarshal([]byte(raw), &saved)
	for jid, at := range saved {
		if now.Sub(time.Unix(at, 0)) < NameLookupTTL {
			fresh[jid] = at
		}
	}
	return fresh
}

// NameLookups devuelve los chats consultados hace menos de NameLookupTTL.
func (s *Store) NameLookups(now time.Time) map[string]bool {
	s.readMu.RLock()
	defer s.readMu.RUnlock()
	var raw string
	_ = s.readDB.QueryRow(`SELECT value FROM app_metadata WHERE key=?`, nameLookupKey).Scan(&raw)
	out := map[string]bool{}
	for jid := range freshLookups(raw, now) {
		out[jid] = true
	}
	return out
}

// MarkNameLookups anota los consultados; Clear lo borra con el resto de la cuenta.
func (s *Store) MarkNameLookups(jids []string, now time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	var raw string
	_ = s.db.QueryRow(`SELECT value FROM app_metadata WHERE key=?`, nameLookupKey).Scan(&raw)
	saved := freshLookups(raw, now)
	for _, jid := range jids {
		saved[jid] = now.Unix()
	}
	data, err := json.Marshal(saved)
	if err != nil {
		return err
	}
	_, err = s.db.Exec(upsertMeta, nameLookupKey, string(data))
	return err
}
