package store

import (
	"encoding/base64"
	"encoding/json"
	"errors"
)

// LimitChatReply bounds the encoded page after preview names are resolved.
// A shortened page continues at its last included chat using the usual cursor.
func LimitChatReply(page Page, q Query) (Page, error) {
	// The reservation covers JSON keys and a maximum-size cursor. The remaining
	// protocol envelope fits in the separate margin below the 1 MiB line limit.
	const reservation = 4096
	size := reservation
	for i, chat := range page.Chats {
		encoded, err := json.Marshal(chat)
		if err != nil {
			return Page{}, err
		}
		size += len(encoded) + 1
		if size <= pageBytes {
			continue
		}
		if i == 0 {
			return Page{}, errors.New("chat exceeds reply budget")
		}
		last := page.Chats[i-1]
		b, err := json.Marshal(makeChatCursor(last, q))
		if err != nil {
			return Page{}, err
		}
		next := base64.RawURLEncoding.EncodeToString(b)
		if len(next) > 2048 {
			return Page{}, errors.New("chat cursor exceeds reply budget")
		}
		page.Chats = page.Chats[:i]
		page.NextCursor = &next
		return page, nil
	}
	return page, nil
}

func makeChatCursor(last Chat, q Query) cursor {
	empty := isEmptyNormalGroup(last)
	return cursor{P: last.Pinned, T: stamp(last), J: last.JID, F: q.Filter, A: q.Archived, Q: q.Query, C: last.ContactOnly, E: &empty}
}
