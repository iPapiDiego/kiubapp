// Package protocol implements the sidecar's versioned NDJSON contract.
package protocol

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"sync"
	"unicode/utf8"

	"whatsapp-app/sidecar/internal/store"
)

const MaxLine = 1 << 20

type Command struct {
	V                int                   `json:"v"`
	ID               string                `json:"id"`
	Cmd              string                `json:"cmd"`
	Args             json.RawMessage       `json:"args"`
	PreviewRequestID string                `json:"-"`
	URL              string                `json:"-"`
	Phone            string                `json:"-"`
	NewChat          NewChatArgs           `json:"-"`
	List             store.Query           `json:"-"`
	JID              string                `json:"-"`
	Conversation     Conversation          `json:"-"`
	Media            MediaArgs             `json:"-"`
	F5               F5Args                `json:"-"`
	Chat             ChatArgs              `json:"-"`
	People           PeopleArgs            `json:"-"`
	Forward          ForwardArgs           `json:"-"`
	Action           ActionArgs            `json:"-"`
	Draft            store.Draft           `json:"-"`
	QuickReply       store.QuickReplyInput `json:"-"`
	QuickReplyIDs    []string              `json:"-"`
	Send             SendArgs              `json:"-"`
}
type Error struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *Error) Error() string          { return e.Message }
func fault(code, message string) *Error { return &Error{code, message} }

var phonePattern = regexp.MustCompile(`^[0-9]{8,15}$`)
var directJIDUser = regexp.MustCompile(`^[0-9]+$`)
var groupJIDUser = regexp.MustCompile(`^[0-9]+(-[0-9]+)?$`)

// Parse validates an entire command without exposing the supplied data in errors.
func Parse(line []byte) (Command, *Error) {
	var c Command
	if len(line) > MaxLine {
		return c, fault("line_too_large", "Command exceeds size limit")
	}
	if !utf8.Valid(line) {
		return c, fault("invalid_request", "Invalid command format")
	}
	dec := json.NewDecoder(bytes.NewReader(line))
	dec.DisallowUnknownFields()
	if dec.Decode(&c) != nil || dec.Decode(new(any)) != io.EOF {
		return c, fault("invalid_request", "Invalid command format")
	}
	if c.V != 1 || c.ID == "" || c.Cmd == "" || len(c.Args) == 0 || bytes.Equal(c.Args, []byte("null")) {
		return c, fault("invalid_request", "Invalid command format")
	}
	var args map[string]json.RawMessage
	if json.Unmarshal(c.Args, &args) != nil || args == nil {
		return c, fault("invalid_args", "Invalid command arguments")
	}
	switch c.Cmd {
	case "privacy_state", "status", "account_epoch", "pair_qr", "logout", "shutdown", "clear_media_cache", "storage_usage", "free_memory":
		if len(args) != 0 {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "link_preview":
		if len(args) < 1 || len(args) > 2 || json.Unmarshal(args["url"], &c.URL) != nil || len(c.URL) == 0 || len(c.URL) > 2048 {
			return c, fault("invalid_args", "Invalid command arguments")
		}
		if raw, ok := args["request_id"]; ok {
			if json.Unmarshal(raw, &c.PreviewRequestID) != nil || !validPreviewRequestID(c.PreviewRequestID) {
				return c, fault("invalid_args", "Invalid command arguments")
			}
		} else if len(args) != 1 {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "link_preview_cancel":
		if len(args) != 1 || json.Unmarshal(args["request_id"], &c.PreviewRequestID) != nil || !validPreviewRequestID(c.PreviewRequestID) {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "pair_phone":
		if len(args) != 1 || json.Unmarshal(args["phone"], &c.Phone) != nil || !phonePattern.MatchString(c.Phone) {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "new_chat":
		var ok bool
		c.NewChat, ok = parseNewChat(c.Args)
		if !ok {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "chats_list":
		var fields struct {
			Filter   *string `json:"filter"`
			Archived *bool   `json:"archived"`
			Query    *string `json:"query"`
			Limit    *int    `json:"limit"`
			Cursor   *string `json:"cursor"`
		}
		decoder := json.NewDecoder(bytes.NewReader(c.Args))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&fields) != nil || fields.Filter == nil || fields.Archived == nil || fields.Query == nil || fields.Limit == nil || (*fields.Filter != "all" && *fields.Filter != "unread" && *fields.Filter != "favorites" && *fields.Filter != "groups" && *fields.Filter != "channels" && *fields.Filter != "communities") || utf8.RuneCountInString(*fields.Query) > 100 || *fields.Limit < 1 || *fields.Limit > 500 || fields.Cursor != nil && len(*fields.Cursor) > 2048 {
			return c, fault("invalid_args", "Invalid command arguments")
		}
		c.List = store.Query{Filter: *fields.Filter, Archived: *fields.Archived, Query: *fields.Query, Limit: *fields.Limit, Cursor: fields.Cursor}
	case "draft_get", "draft_put", "draft_delete":
		var ok bool
		c.Draft, ok = parseDraft(c.Cmd, c.Args)
		if !ok {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "quick_replies_list":
		if len(args) != 0 {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "quick_reply_save", "quick_reply_delete", "quick_reply_order":
		var ok bool
		c.QuickReply, c.QuickReplyIDs, ok = parseQuickReply(c.Cmd, c.Args)
		if !ok {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "chat_avatar":
		if len(args) != 1 || json.Unmarshal(args["jid"], &c.JID) != nil || !validJID(c.JID) {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "chat_action", "chat_info", "chat_avatar_full":
		var ok bool
		c.Chat, ok = parseChat(c.Cmd, c.Args)
		if !ok {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "person_info", "messages_by_sender", "resolve_mentions":
		var ok bool
		c.People, ok = parsePeople(c.Cmd, c.Args)
		if !ok {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "edit_message", "delete_message", "pin_message", "message_info", "chat_permissions", "forward_limit":
		var ok bool
		c.Action, ok = parseAction(c.Cmd, c.Args)
		if !ok {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "forward_message", "forward_blocked":
		var ok bool
		c.Forward, ok = parseForward(c.Cmd, c.Args)
		if !ok {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "messages_list", "messages_search", "messages_around", "messages_older", "send_text", "mark_read", "react", "set_typing", "subscribe_presence", "set_presence", "discard_failed", "attachment_lookup":
		var ok bool
		c.Conversation, ok = parseConversation(c.Cmd, c.Args)
		if !ok {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "message_thumb", "media_download", "send_media", "send_voice", "gallery_list", "star", "starred_list":
		var ok bool
		c.Media, ok = parseMedia(c.Cmd, c.Args)
		if !ok {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "send_poll", "vote_poll", "send_location", "contacts_preview", "send_contacts", "sticker_list", "sticker_open", "sticker_import", "sticker_set_saved", "sticker_save_message", "send_sticker", "retry_message":
		var ok bool
		c.Send, ok = parseSend(c.Cmd, c.Args)
		if !ok {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "profile_get", "profile_qr", "profile_qr_revoke", "profile_set_name", "profile_set_about", "profile_set_photo", "statuses_list", "status_seen", "status_reply", "status_post_text", "communities_list", "calls_list", "calls_chat", "call_reject", "status_post_photo", "status_privacy", "status_delete":
		var ok bool
		c.F5, ok = parseF5(c.Cmd, c.Args)
		if !ok {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	default:
		return c, fault("unknown_command", "Unknown command")
	}
	return c, nil
}

// Writer serializes concurrent responses and events to a single NDJSON stream.
type Writer struct {
	mu  sync.Mutex
	out io.Writer
}

var errLineTooLarge = errors.New("line too large")

func NewWriter(w io.Writer) *Writer { return &Writer{out: w} }

// write no emite líneas que Rust descartaría: dejarían la petición colgada.
func (w *Writer) write(v any) error {
	line, err := json.Marshal(v)
	if err != nil {
		return err
	}
	if len(line) > MaxLine {
		return errLineTooLarge
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	_, err = w.out.Write(append(line, '\n'))
	return err
}
func (w *Writer) Success(id string, data any) error {
	err := w.write(struct {
		V    int    `json:"v"`
		ID   string `json:"id"`
		OK   bool   `json:"ok"`
		Data any    `json:"data"`
	}{1, id, true, data})
	if errors.Is(err, errLineTooLarge) {
		return w.Failure(id, fault("response_too_large", "Response exceeds size limit"))
	}
	return err
}
func (w *Writer) Failure(id string, e *Error) error {
	return w.write(struct {
		V     int    `json:"v"`
		ID    string `json:"id"`
		OK    bool   `json:"ok"`
		Error *Error `json:"error"`
	}{1, id, false, e})
}
func (w *Writer) Event(event string, data any) error {
	return w.write(struct {
		V     int    `json:"v"`
		Event string `json:"event"`
		Data  any    `json:"data"`
	}{1, event, data})
}

// ReadLines calls handle once per line and rejects overlong input without buffering it.
func ReadLines(r io.Reader, handle func([]byte) bool) error {
	reader := bufio.NewReaderSize(r, 4096)
	var line []byte
	for {
		part, err := reader.ReadSlice('\n')
		if len(line)+len(part) > MaxLine+1 {
			return errors.New("line too large")
		}
		line = append(line, part...)
		if err == bufio.ErrBufferFull {
			continue
		}
		if len(line) > 0 {
			line = bytes.TrimSuffix(line, []byte{'\n'})
			if len(line) > MaxLine {
				return errors.New("line too large")
			}
			if !handle(line) {
				return nil
			}
		}
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		line = nil
	}
}
