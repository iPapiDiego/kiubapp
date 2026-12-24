package waclient

import (
	"context"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
	syncer "whatsapp-app/sidecar/internal/sync"
)

// editMessage envía la edición y solo entonces cambia la copia local.
func (c *Client) editMessage(ctx context.Context, jid types.JID, m store.Message, text string, net *actionNet, now time.Time) error {
	if net == nil || !editable(m, now) {
		return errNotAllowed
	}
	descriptor, descriptorErr := c.chats.Media(jid.String(), m.ID)
	updated := m
	updated.Edited = true
	// Solo las menciones cuyo «@usuario» sigue en el texto nuevo.
	updated.Mentions = keptMentions(text, mentionsOf(m, descriptor))
	var content *waE2E.Message
	if m.Kind == "text" {
		updated.Text = &text
		var thumb []byte
		// La tarjeta que ya traía se conserva si el enlace sigue en el texto.
		if m.Link != nil && syncer.ForwardLink(text, m.Link) != "" {
			if descriptorErr == nil {
				thumb = descriptor.GetExtendedTextMessage().GetJPEGThumbnail()
			}
			content = textCopy(updated, thumb)
		} else {
			updated.Link = nil
			content = &waE2E.Message{Conversation: proto.String(text)}
		}
		content = withMentions(content, updated.Mentions)
	} else {
		if descriptorErr != nil {
			return errNotAllowed
		}
		updated.Caption = &text
		var err error
		if content, err = captioned(descriptor, text, updated.Mentions); err != nil {
			return err
		}
	}
	// El método no usa el cliente: construye el sobre de edición de whatsmeow.
	if err := net.send(ctx, jid, (*whatsmeow.Client)(nil).BuildEdit(jid, m.ID, content)); err != nil {
		return err
	}
	updated, err := c.chats.UpdateEdited(updated)
	if err != nil {
		return err
	}
	// Eliminado mientras salía la edición: no hay nada que actualizar.
	if updated.Kind == "deleted" {
		return nil
	}
	if m.Link != nil && updated.Link == nil {
		if err := c.chats.DeleteMedia(jid.String(), m.ID); err != nil {
			return err
		}
	} else if updated.Media != nil {
		source := proto.Clone(descriptor).(*waE2E.Message)
		if x := source.GetImageMessage(); x != nil {
			x.Caption, x.ContextInfo = &text, mentionContext(x.ContextInfo, updated.Mentions)
		} else if x := source.GetVideoMessage(); x != nil {
			x.Caption, x.ContextInfo = &text, mentionContext(x.ContextInfo, updated.Mentions)
		}
		if err := c.chats.SaveMedia(jid.String(), m.ID, source); err != nil {
			return err
		}
	}
	c.syncer.Edited(updated)
	return nil
}

// captioned repite la foto o el vídeo ya subidos con el pie nuevo.
func captioned(source *waE2E.Message, text string, mentions []string) (*waE2E.Message, error) {
	if x := source.GetImageMessage(); x != nil {
		copied := proto.Clone(x).(*waE2E.ImageMessage)
		copied.Caption, copied.ContextInfo = &text, mentionContext(copied.ContextInfo, mentions)
		return &waE2E.Message{ImageMessage: copied}, nil
	}
	if x := source.GetVideoMessage(); x != nil {
		copied := proto.Clone(x).(*waE2E.VideoMessage)
		copied.Caption, copied.ContextInfo = &text, mentionContext(copied.ContextInfo, mentions)
		return &waE2E.Message{VideoMessage: copied}, nil
	}
	return nil, errNotAllowed
}
