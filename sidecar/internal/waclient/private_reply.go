package waclient

import (
	"errors"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

var errPrivateQuote = errors.New("private quote unavailable")

// privateQuote cita un mensaje de un grupo en el chat de su autor. Falla antes
// que enviar sin la cita o citar a alguien en el chat de otra persona.
func (c *Client) privateQuote(to types.JID, a protocol.Conversation) (*waE2E.ContextInfo, *store.Quoted, error) {
	group, err := types.ParseJID(*a.ReplyChatJID)
	if err != nil || group.Server != types.GroupServer || a.ReplyTo == nil {
		return nil, nil, errPrivateQuote
	}
	quoted, err := c.chats.GetMessage(group.String(), *a.ReplyTo)
	if err != nil || quoted.Kind == "deleted" || quoted.FromMe || quoted.ViewOnce {
		return nil, nil, errPrivateQuote
	}
	author, err := types.ParseJID(quoted.SenderJID)
	if err != nil || c.syncer.Canonical(author.ToNonAD()) != c.syncer.Canonical(to.ToNonAD()) {
		return nil, nil, errPrivateQuote
	}
	info, local := buildQuotedContext(quoted)
	info.RemoteJID = proto.String(group.String())
	local.ChatJID, local.SenderJID = group.String(), quoted.SenderJID
	return info, local, nil
}
