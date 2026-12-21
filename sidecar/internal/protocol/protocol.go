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
)

const MaxLine = 1 << 20

type Command struct {
	V     int             `json:"v"`
	ID    string          `json:"id"`
	Cmd   string          `json:"cmd"`
	Args  json.RawMessage `json:"args"`
	Phone string          `json:"-"`
}
type Error struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *Error) Error() string          { return e.Message }
func fault(code, message string) *Error { return &Error{code, message} }

var phonePattern = regexp.MustCompile(`^[0-9]{8,15}$`)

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
	case "status", "pair_qr", "logout", "shutdown":
		if len(args) != 0 {
			return c, fault("invalid_args", "Invalid command arguments")
		}
	case "pair_phone":
		if len(args) != 1 || json.Unmarshal(args["phone"], &c.Phone) != nil || !phonePattern.MatchString(c.Phone) {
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
	enc *json.Encoder
}

func NewWriter(w io.Writer) *Writer { return &Writer{enc: json.NewEncoder(w)} }
func (w *Writer) write(v any) error { w.mu.Lock(); defer w.mu.Unlock(); return w.enc.Encode(v) }
func (w *Writer) Success(id string, data any) error {
	return w.write(struct {
		V    int    `json:"v"`
		ID   string `json:"id"`
		OK   bool   `json:"ok"`
		Data any    `json:"data"`
	}{1, id, true, data})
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
