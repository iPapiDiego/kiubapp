package store

import (
	"database/sql"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
)

// fillStickerSound marca al leer los stickers con audio guardados sin la marca,
// desde su descriptor privado. No reescribe la base ni recorre otros mensajes.
func fillStickerSound(db *sql.DB, m *Message) {
	if m.Kind != "sticker" || m.Media == nil || m.Media.HasSound {
		return
	}
	var b []byte
	if db.QueryRow(`SELECT descriptor FROM media_sources WHERE chat_jid=? AND id=?`, m.ChatJID, m.ID).Scan(&b) != nil {
		return
	}
	source := &waE2E.Message{}
	if proto.Unmarshal(b, source) != nil {
		return
	}
	if audio := source.GetStickerMessage().GetAudioMessage(); audio != nil {
		m.Media.HasSound, m.Media.Duration = true, audio.GetSeconds()
	}
}
