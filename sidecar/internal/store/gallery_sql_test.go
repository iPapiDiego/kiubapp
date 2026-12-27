package store

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"reflect"
	"testing"
)

// legacyGallery preserves the pre-filter implementation as a comparison oracle.
func legacyGallery(s *Store, kinds []string, chat *string, starred bool, limit int, before *string) (GalleryPage, error) {
	out := GalleryPage{Items: []GalleryItem{}}
	fb, _ := json.Marshal(struct {
		Kinds   []string
		Chat    *string
		Starred bool
	}{kinds, chat, starred})
	filter := string(fb)
	cur := galleryCursor{Timestamp: 1 << 62, ID: "~", Chat: "~", Filter: filter}
	if before != nil {
		b, e := base64.RawURLEncoding.DecodeString(*before)
		if e != nil {
			return out, e
		}
		if e = json.Unmarshal(b, &cur); e != nil {
			return out, e
		}
	}
	rows, err := s.readDB.Query(`SELECT data FROM messages WHERE (timestamp<? OR (timestamp=? AND id<?) OR (timestamp=? AND id=? AND chat_jid<?)) ORDER BY timestamp DESC,id DESC,chat_jid DESC`, cur.Timestamp, cur.Timestamp, cur.ID, cur.Timestamp, cur.ID, cur.Chat)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	size := 0
	for rows.Next() {
		var b []byte
		var m Message
		if err = rows.Scan(&b); err != nil {
			return out, err
		}
		if err = json.Unmarshal(b, &m); err != nil {
			return out, err
		}
		m.Clamp()
		if chat != nil && m.ChatJID != *chat || starred && !m.Starred {
			continue
		}
		if !starred {
			found := false
			for _, kind := range kinds {
				if kind == m.Kind {
					found = true
					break
				}
			}
			if !found {
				continue
			}
		}
		if _, err = encodeForReply(&m); err != nil {
			return out, err
		}
		item := GalleryItem{m}
		encoded, err := json.Marshal(item)
		if err != nil {
			return out, err
		}
		if len(out.Items) > 0 && (len(out.Items) >= limit || size+len(encoded) > pageBytes) {
			last := out.Items[len(out.Items)-1].Message
			b, _ := json.Marshal(galleryCursor{last.Timestamp, last.ID, last.ChatJID, filter})
			v := base64.RawURLEncoding.EncodeToString(b)
			out.NextBefore = &v
			break
		}
		size += len(encoded)
		out.Items = append(out.Items, item)
	}
	return out, rows.Err()
}

func TestGalleryMatchesLegacyAcrossFiltersAndMerge(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	lid, pn, channel := "123@lid", "123@s.whatsapp.net", "123@newsletter"
	if _, err = s.Update(lid, func(c *Chat) { c.JID = lid; c.Name = "Synthetic" }); err != nil {
		t.Fatal(err)
	}
	chats := []string{lid, pn, channel}
	kinds := []string{"image", "video", "audio", "document", "text", "deleted"}
	for i := 0; i < 72; i++ {
		m := Message{ID: fmt.Sprintf("id%02d", i/3), ChatJID: chats[i%3], Timestamp: int64(i / 12), Kind: kinds[i%len(kinds)], Starred: i%4 == 0, Edited: i%5 == 0, ViewOnce: i%7 == 0}
		if err = s.PutMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	// Exercise real updates, including a starred message deleted after it was
	// first stored and a view-once image whose caption was edited.
	deleted := Message{ID: "updated-delete", ChatJID: lid, Timestamp: 5, Kind: "image", Starred: true}
	if err = s.PutMessage(deleted); err != nil {
		t.Fatal(err)
	}
	deleted.Kind = "deleted"
	if err = s.PutMessage(deleted); err != nil {
		t.Fatal(err)
	}
	caption := "edited"
	edited := Message{ID: "updated-edit", ChatJID: lid, Timestamp: 5, Kind: "image", Starred: true, ViewOnce: true}
	if err = s.PutMessage(edited); err != nil {
		t.Fatal(err)
	}
	edited.Edited, edited.Caption = true, &caption
	if err = s.PutMessage(edited); err != nil {
		t.Fatal(err)
	}
	if _, err = s.MergeChat(lid, pn); err != nil {
		t.Fatal(err)
	}
	for _, chat := range []*string{nil, &lid, &pn, &channel} {
		for _, star := range []bool{false, true} {
			for _, ks := range [][]string{{"image", "video"}, {"document", "audio"}, nil} {
				var cursor *string
				for {
					want, e := legacyGallery(s, ks, chat, star, 3, cursor)
					if e != nil {
						t.Fatal(e)
					}
					got, e := s.Gallery(ks, chat, star, 3, cursor)
					if e != nil {
						t.Fatal(e)
					}
					if !reflect.DeepEqual(got, want) {
						t.Fatalf("gallery differs: chat=%v star=%v kinds=%v\ngot=%+v\nwant=%+v", chat, star, ks, got, want)
					}
					if got.NextBefore == nil {
						break
					}
					cursor = got.NextBefore
				}
			}
		}
	}
}

func TestStarredPartialIndexDoesNotChangeResults(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err = s.PutMessage(Message{ID: "one", ChatJID: "1@s.whatsapp.net", Timestamp: 1, Kind: "image", Starred: true}); err != nil {
		t.Fatal(err)
	}
	if err = s.createGalleryIndex(); err != nil {
		t.Fatal(err)
	}
	var sql string
	if err = s.readDB.QueryRow(`SELECT sql FROM sqlite_master WHERE type='index' AND name='message_starred_gallery'`).Scan(&sql); err != nil {
		t.Fatal(err)
	}
	if sql == "" {
		t.Fatal("missing partial index")
	}
	want, err := legacyGallery(s, nil, nil, true, 10, nil)
	if err != nil {
		t.Fatal(err)
	}
	got, err := s.Gallery(nil, nil, true, 10, nil)
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("indexed gallery differs: %v", err)
	}
}
