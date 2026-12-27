package waclient

import (
	"context"
	"strings"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
	"whatsapp-app/sidecar/internal/vcard"
)

type contactPreview struct {
	JID   string  `json:"jid"`
	Name  string  `json:"name"`
	Phone *string `json:"phone"`
}

type contactLookup struct {
	resolvePN func(types.JID) types.JID
	name      func(types.JID) string
}

type resolvedContact struct {
	JID    string
	PN     types.JID
	Name   string
	Digits string
	Card   store.Contact
	VCard  string
}

func (c *Client) contactLookupFor(ctx context.Context) contactLookup {
	cli := c.currentWA()
	useContacts := cli != nil && cli.Store != nil && cli.Store.ID != nil && cli.Store.Contacts != nil
	lookup := contactLookup{
		resolvePN: func(jid types.JID) types.JID {
			if jid.Server != types.HiddenUserServer {
				return types.JID{}
			}
			if c.syncer != nil && c.syncer.ResolvePN != nil {
				if pn := c.syncer.ResolvePN(jid).ToNonAD(); !pn.IsEmpty() {
					return pn
				}
			}
			if cli != nil && cli.Store != nil && cli.Store.LIDs != nil {
				if pn, err := cli.Store.LIDs.GetPNForLID(ctx, jid); err == nil && !pn.IsEmpty() {
					return pn.ToNonAD()
				}
			}
			return types.JID{}
		},
		name: func(jid types.JID) string {
			if c.syncer != nil && c.syncer.Name != nil {
				if name := store.CleanName(c.syncer.Name(jid)); name != "" {
					return name
				}
			}
			if cli != nil && useContacts {
				if name := c.contactName(ctx, cli, jid); name != "" {
					return name
				}
			}
			if c.chats != nil {
				if chat, err := c.chats.Get(jid.String()); err == nil {
					if name := store.CleanName(chat.Name); name != "" && !store.IsFallbackName(name) {
						return name
					}
				}
			}
			return ""
		},
	}
	return lookup
}

func shareableDigits(jid types.JID) string {
	if jid.Server != types.DefaultUserServer {
		return ""
	}
	user := jid.User
	if len(user) < 8 || len(user) > 15 || strings.Trim(user, "0123456789") != "" {
		return ""
	}
	return user
}

func (l contactLookup) resolve(raw string) resolvedContact {
	jid, err := types.ParseJID(raw)
	if err != nil {
		return resolvedContact{JID: raw}
	}
	jid = jid.ToNonAD()
	out := resolvedContact{JID: raw}
	pn := jid
	if jid.Server == types.HiddenUserServer && l.resolvePN != nil {
		pn = l.resolvePN(jid)
	}
	out.PN = pn
	if !pn.IsEmpty() && pn.Server == types.DefaultUserServer {
		out.Digits = shareableDigits(pn)
	}
	name := ""
	if l.name != nil {
		name = l.name(jid)
		if name == "" && !pn.IsEmpty() && pn != jid {
			name = l.name(pn)
		}
	}
	fallbackJID := pn
	if fallbackJID.IsEmpty() {
		fallbackJID = jid
	}
	out.Name = store.ClipRunes(store.FirstValidName(name, store.FallbackName(fallbackJID)), 128)
	if out.Name == "" {
		out.Name = "Contacto sin nombre"
	}
	if out.Digits != "" {
		out.Card = store.Contact{Name: out.Name, Phones: []store.ContactPhone{{Number: "+" + out.Digits, WaID: out.Digits}}}
		out.VCard = vcard.Build(out.Name, out.Digits)
	} else {
		out.Card = store.Contact{Name: out.Name, Phones: []store.ContactPhone{}}
	}
	return out
}

func (c *Client) previewContacts(ctx context.Context, jids []string) (any, error) {
	lookup := c.contactLookupFor(ctx)
	out := make([]contactPreview, 0, len(jids))
	for _, raw := range jids {
		contact := lookup.resolve(raw)
		item := contactPreview{JID: raw, Name: contact.Name}
		if contact.Digits != "" {
			phone := "+" + contact.Digits
			item.Phone = &phone
		}
		out = append(out, item)
	}
	return map[string]any{"contacts": out}, nil
}

func (c *Client) resolveContacts(ctx context.Context, jids []string) ([]resolvedContact, error) {
	lookup := c.contactLookupFor(ctx)
	cards := make([]resolvedContact, 0, len(jids))
	for _, raw := range jids {
		contact := lookup.resolve(raw)
		if contact.Digits == "" {
			return nil, ErrInvalidArgs
		}
		cards = append(cards, contact)
	}
	return cards, nil
}

func buildContactsBody(cards []resolvedContact) *waE2E.Message {
	if len(cards) == 0 {
		return nil
	}
	contactMessage := func(card resolvedContact) *waE2E.ContactMessage {
		return &waE2E.ContactMessage{DisplayName: proto.String(card.Card.Name), Vcard: proto.String(card.VCard)}
	}
	if len(cards) == 1 {
		return &waE2E.Message{ContactMessage: contactMessage(cards[0])}
	}
	items := make([]*waE2E.ContactMessage, 0, len(cards))
	for _, card := range cards {
		items = append(items, contactMessage(card))
	}
	return &waE2E.Message{ContactsArrayMessage: &waE2E.ContactsArrayMessage{DisplayName: proto.String(cards[0].Card.Name), Contacts: items}}
}
