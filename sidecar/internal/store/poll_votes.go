package store

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"strings"

	"whatsapp-app/sidecar/internal/vcard"
)

// Poll es la encuesta mostrada en una burbuja: pregunta, opciones y recuento.
type Poll struct {
	Question string       `json:"question"`
	Options  []PollOption `json:"options"`
	Multiple bool         `json:"multiple"`
	Voters   int          `json:"voters"`
}

// PollOption es una opción con su recuento local y la marca del voto propio.
type PollOption struct {
	Name  string `json:"name"`
	Votes int    `json:"votes"`
	Mine  bool   `json:"mine"`
	// Hash es el SHA-256 del nombre original si se recortó al recibirlo.
	Hash string `json:"hash,omitempty"`
}

// Location es la ubicación compartida en el chat, sin URL ni miniatura.
type Location struct {
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
	Name      string  `json:"name"`
	Address   string  `json:"address"`
}

// Contact y ContactPhone son la tarjeta ya interpretada; nunca la vCard cruda.
type Contact = vcard.Card
type ContactPhone = vcard.Phone

// ErrInvalidVote rechaza un voto que no corresponde a una encuesta o excede
// las respuestas permitidas.
var ErrInvalidVote = errors.New("invalid poll vote")

func HashOptionName(name string) string {
	sum := sha256.Sum256([]byte(name))
	return hex.EncodeToString(sum[:])
}

func encodeVoteHashes(hashes [][]byte) string {
	var b strings.Builder
	seen := map[string]bool{}
	for _, hash := range hashes {
		if len(hash) != 32 {
			continue
		}
		key := hex.EncodeToString(hash)
		if seen[key] {
			continue
		}
		if len(seen) >= 64 {
			break
		}
		seen[key] = true
		b.WriteString(key)
	}
	return b.String()
}

func decodeVoteHashes(text string) []string {
	if len(text) == 0 || len(text)%64 != 0 {
		return nil
	}
	out := make([]string, 0, len(text)/64)
	for i := 0; i+64 <= len(text); i += 64 {
		chunk := text[i : i+64]
		if _, err := hex.DecodeString(chunk); err != nil {
			continue
		}
		out = append(out, chunk)
	}
	return out
}

func pollOptionMatches(poll *Poll) map[string][]int {
	match := map[string][]int{}
	for i := range poll.Options {
		opt := &poll.Options[i]
		key := HashOptionName(opt.Name)
		match[key] = append(match[key], i)
		if opt.Hash != "" && opt.Hash != key {
			match[opt.Hash] = append(match[opt.Hash], i)
		}
	}
	return match
}

func applyPollVotes(rows *sql.Rows, poll *Poll) error {
	for i := range poll.Options {
		poll.Options[i].Votes = 0
		poll.Options[i].Mine = false
	}
	poll.Voters = 0
	match := pollOptionMatches(poll)
	voters := 0
	for rows.Next() {
		var voter, hashes string
		var fromMe int
		if err := rows.Scan(&voter, &hashes, &fromMe); err != nil {
			return err
		}
		selected := map[int]bool{}
		for _, key := range decodeVoteHashes(hashes) {
			for _, index := range match[key] {
				selected[index] = true
			}
		}
		if len(selected) == 0 {
			continue
		}
		voters++
		for index := range selected {
			poll.Options[index].Votes++
			if fromMe != 0 {
				poll.Options[index].Mine = true
			}
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	poll.Voters = voters
	return nil
}

func recomputePollTx(tx *sql.Tx, chat, id string, poll *Poll) error {
	rows, err := tx.Query(`SELECT voter,hashes,from_me FROM poll_votes WHERE chat_jid=? AND message_id=?`, chat, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	return applyPollVotes(rows, poll)
}

func aliasPN(db *sql.DB, jid string) string {
	if !strings.HasSuffix(jid, "@lid") {
		return ""
	}
	var pn string
	if db.QueryRow(`SELECT pn FROM chat_aliases WHERE lid=?`, jid).Scan(&pn) != nil {
		return ""
	}
	return pn
}

// PutPollVote registra el voto de una persona en una encuesta existente: gana
// el ts_ms mayor, vacío retira el voto y los hashes desconocidos no cuentan.
// Devuelve el mensaje de la encuesta con el recuento recalculado.
func (s *Store) PutPollVote(chat, messageID, voter string, hashes [][]byte, tsMs int64, fromMe bool) (Message, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	m, err := s.getMessage(chat, messageID)
	if err != nil {
		return m, err
	}
	if m.Kind != "poll" || m.Poll == nil {
		return m, ErrInvalidVote
	}
	if fromMe {
		voter = "me"
	} else if voter == "me" {
		fromMe = true
	} else if voter == "" {
		return m, ErrInvalidVote
	} else if pn := aliasPN(s.db, voter); pn != "" {
		voter = pn
	}
	encoded := encodeVoteHashes(hashes)
	if !m.Poll.Multiple {
		match := pollOptionMatches(m.Poll)
		selected := map[int]bool{}
		for _, key := range decodeVoteHashes(encoded) {
			for _, index := range match[key] {
				selected[index] = true
			}
		}
		if len(selected) > 1 {
			return m, ErrInvalidVote
		}
	}
	tx, err := s.db.Begin()
	if err != nil {
		return m, err
	}
	defer tx.Rollback()
	var previous int64
	err = tx.QueryRow(`SELECT ts_ms FROM poll_votes WHERE chat_jid=? AND message_id=? AND voter=?`, chat, messageID, voter).Scan(&previous)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return m, err
	}
	if err == nil && tsMs <= previous {
		return m, nil
	}
	if _, err = tx.Exec(`INSERT INTO poll_votes(chat_jid,message_id,voter,hashes,ts_ms,from_me) VALUES(?,?,?,?,?,?)
 ON CONFLICT(chat_jid,message_id,voter) DO UPDATE SET hashes=excluded.hashes,ts_ms=excluded.ts_ms,from_me=excluded.from_me`, chat, messageID, voter, encoded, tsMs, boolInt(fromMe)); err != nil {
		return m, err
	}
	if err = recomputePollTx(tx, chat, messageID, m.Poll); err != nil {
		return m, err
	}
	b, err := marshalStoredMessage(m)
	if err != nil {
		return m, err
	}
	if _, err = tx.Exec(`UPDATE messages SET data=? WHERE chat_jid=? AND id=?`, b, chat, messageID); err != nil {
		return m, err
	}
	if err = tx.Commit(); err != nil {
		return m, err
	}
	return m, nil
}

func boolInt(v bool) int {
	if v {
		return 1
	}
	return 0
}

// rekeyPollVotesTx traslada una conversación LID a PN: tanto la clave del chat
// como los votantes que eran ese LID pasan al número, conservando el voto más
// reciente para que la misma persona cuente una sola vez.
func rekeyPollVotesTx(tx *sql.Tx, lid, pn string) error {
	steps := []struct {
		query string
		args  []any
	}{
		{`DELETE FROM poll_votes WHERE chat_jid=? AND EXISTS (SELECT 1 FROM poll_votes p WHERE p.chat_jid=? AND p.message_id=poll_votes.message_id AND p.voter=poll_votes.voter AND p.ts_ms>=poll_votes.ts_ms)`, []any{lid, pn}},
		{`DELETE FROM poll_votes WHERE chat_jid=? AND EXISTS (SELECT 1 FROM poll_votes p WHERE p.chat_jid=? AND p.message_id=poll_votes.message_id AND p.voter=poll_votes.voter AND p.ts_ms>poll_votes.ts_ms)`, []any{pn, lid}},
		{`INSERT OR REPLACE INTO poll_votes(chat_jid,message_id,voter,hashes,ts_ms,from_me) SELECT ?,message_id,voter,hashes,ts_ms,from_me FROM poll_votes WHERE chat_jid=?`, []any{pn, lid}},
		{`DELETE FROM poll_votes WHERE chat_jid=?`, []any{lid}},
		{`DELETE FROM poll_votes WHERE voter=? AND EXISTS (SELECT 1 FROM poll_votes p WHERE p.chat_jid=poll_votes.chat_jid AND p.message_id=poll_votes.message_id AND p.voter=? AND p.ts_ms>=poll_votes.ts_ms)`, []any{lid, pn}},
		{`DELETE FROM poll_votes WHERE voter=? AND EXISTS (SELECT 1 FROM poll_votes p WHERE p.chat_jid=poll_votes.chat_jid AND p.message_id=poll_votes.message_id AND p.voter=? AND p.ts_ms>poll_votes.ts_ms)`, []any{pn, lid}},
		{`INSERT OR REPLACE INTO poll_votes(chat_jid,message_id,voter,hashes,ts_ms,from_me) SELECT chat_jid,message_id,?,hashes,ts_ms,from_me FROM poll_votes WHERE voter=?`, []any{pn, lid}},
		{`DELETE FROM poll_votes WHERE voter=?`, []any{lid}},
	}
	for _, step := range steps {
		if _, err := tx.Exec(step.query, step.args...); err != nil {
			return err
		}
	}
	rows, err := tx.Query(`SELECT DISTINCT message_id FROM poll_votes WHERE chat_jid=?`, pn)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	for _, id := range ids {
		var raw []byte
		if err = tx.QueryRow(`SELECT data FROM messages WHERE chat_jid=? AND id=?`, pn, id).Scan(&raw); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				continue
			}
			return err
		}
		var m Message
		if err = unmarshalStoredMessage(raw, &m); err != nil {
			return err
		}
		if m.Kind != "poll" || m.Poll == nil {
			continue
		}
		if err = recomputePollTx(tx, pn, id, m.Poll); err != nil {
			return err
		}
		b, err := marshalStoredMessage(m)
		if err != nil {
			return err
		}
		if _, err = tx.Exec(`UPDATE messages SET data=? WHERE chat_jid=? AND id=?`, b, pn, id); err != nil {
			return err
		}
	}
	return nil
}

// refreshPollVotes recalcula el recuento al reescribir una encuesta para no
// perder los votos guardados en poll_votes. Se llama con s.mu tomado.
func (s *Store) refreshPollVotes(m *Message) error {
	if m.Kind != "poll" || m.Poll == nil {
		return nil
	}
	rows, err := s.db.Query(`SELECT voter,hashes,from_me FROM poll_votes WHERE chat_jid=? AND message_id=?`, m.ChatJID, m.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	return applyPollVotes(rows, m.Poll)
}
