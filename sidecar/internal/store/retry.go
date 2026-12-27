package store

import "encoding/json"

// The retry payload is stored with the row, but omitted from IPC messages.
type storedMessage struct {
	Message
	RetryPayload    []byte `json:"retry_payload,omitempty"`
	OriginalChatJID string `json:"original_chat_jid,omitempty"`
	ServerID        int    `json:"newsletter_server_id,omitempty"`
	PollAuthor      string `json:"poll_author,omitempty"`
}

func marshalStoredMessage(m Message) ([]byte, error) {
	m.Clamp()
	stored := storedMessage{
		Message: m, RetryPayload: m.RetryPayload,
		OriginalChatJID: m.OriginalChatJID, ServerID: m.ServerID, PollAuthor: m.PollAuthor,
	}
	if stored.Message.Kind == "deleted" || stored.Message.Status == nil ||
		(*stored.Message.Status != "pending" && *stored.Message.Status != "failed") {
		stored.Message.RetryPayload = nil
		stored.RetryPayload = nil
	}
	stored.Message.ClientID = ""
	stored.Message.OriginalChatJID = ""
	stored.Message.ServerID = 0
	stored.Message.PollAuthor = ""
	return json.Marshal(stored)
}

func unmarshalStoredMessage(data []byte, m *Message) error {
	var stored storedMessage
	if err := json.Unmarshal(data, &stored); err != nil {
		return err
	}
	*m = stored.Message
	m.RetryPayload = stored.RetryPayload
	m.OriginalChatJID = stored.OriginalChatJID
	m.ServerID = stored.ServerID
	m.PollAuthor = stored.PollAuthor
	m.Clamp()
	return nil
}

// BeginTextRetry atomically claims a failed message without regressing receipts.
func (s *Store) BeginTextRetry(chat, id string) (Message, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	result, err := s.db.Exec(`UPDATE messages SET data=json_set(data,'$.status','pending') WHERE chat_jid=? AND id=? AND json_extract(data,'$.from_me')=1 AND json_extract(data,'$.status')='failed'`, chat, id)
	if err != nil {
		return Message{}, false, err
	}
	changed, err := result.RowsAffected()
	if err != nil {
		return Message{}, false, err
	}
	m, err := s.getMessage(chat, id)
	return m, changed == 1, err
}
