package sync

import (
	"fmt"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"time"
	"whatsapp-app/sidecar/internal/store"
)

func (e *Engine) display(jid types.JID) string {
	if e.Name != nil {
		if n := store.CleanName(e.Name(jid)); n != "" {
			return n
		}
	}
	return e.FallbackName(jid)
}

// statusMessage retiene únicamente estados con menos de 24 horas.
func (e *Engine) statusMessage(info types.MessageInfo, m *waE2E.Message, viewed, skipMedia bool) {
	if m == nil || info.Sender.IsEmpty() || info.ID == "" {
		return
	}
	sender := e.Canonical(info.Sender)
	mapped := e.mapMessage(info, m)
	if mapped.Kind != "text" && mapped.Kind != "image" && mapped.Kind != "video" {
		return
	}
	item := store.StatusItem{ID: info.ID, Kind: mapped.Kind, Text: mapped.Text, Timestamp: info.Timestamp.Unix(), Viewed: viewed, Media: mapped.Media}
	if mapped.Caption != nil {
		item.Text = mapped.Caption
	}
	if x := m.GetExtendedTextMessage(); x != nil && x.BackgroundArgb != nil {
		v := fmt.Sprintf("#%06x", x.GetBackgroundArgb()&0xffffff)
		item.Background = &v
	}
	var source []byte
	if mapped.Media != nil && !skipMedia {
		source, _ = proto.Marshal(m)
	}
	if e.Store.PutStatus(sender.String(), e.display(sender), item, source, time.Now()) == nil {
		e.Emit("status_update", map[string]any{})
	}
}
