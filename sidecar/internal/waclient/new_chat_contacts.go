package waclient

import (
	"context"
	"errors"

	"github.com/nyaruka/phonenumbers"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/store"
)

// newChatContacts obtains each backing collection once; LID cache lookups are in memory.
func (c *Client) newChatContacts(ctx context.Context, cli *whatsmeow.Client) (newChatResult, error) {
	if cli.Store.Contacts == nil {
		return newChatResult{Status: "unavailable"}, nil
	}
	contacts, err := cli.Store.Contacts.GetAllContacts(ctx)
	if err != nil {
		return newChatResult{}, errors.New("contacts unavailable")
	}
	existing := map[string]bool{}
	if c.chats != nil {
		existing, err = c.chats.ChatJIDs(ctx)
		if err != nil {
			return newChatResult{}, errors.New("contacts unavailable")
		}
	}
	pairs := make(map[types.JID]types.JID)
	if cli.Store.LIDs != nil {
		if bulk, ok := cli.Store.LIDs.(interface{ FillCache(context.Context) error }); ok {
			if err = bulk.FillCache(ctx); err != nil {
				return newChatResult{}, errors.New("contacts unavailable")
			}
		}
		pns := make([]types.JID, 0, len(contacts))
		for jid := range contacts {
			if jid.Server == types.DefaultUserServer {
				pns = append(pns, jid.ToNonAD())
			}
		}
		mapped, e := cli.Store.LIDs.GetManyLIDsForPNs(ctx, pns)
		if e != nil {
			return newChatResult{}, errors.New("contacts unavailable")
		}
		for pn, lid := range mapped {
			pairs[lid.ToNonAD()] = pn.ToNonAD()
		}
		// FillCache loads both directions. Unknown mappings remain empty without a SQL query.
		if _, ok := cli.Store.LIDs.(interface{ FillCache(context.Context) error }); ok {
			for jid := range contacts {
				if jid.Server == types.HiddenUserServer {
					pn, e := cli.Store.LIDs.GetPNForLID(ctx, jid.ToNonAD())
					if e != nil {
						return newChatResult{}, errors.New("contacts unavailable")
					}
					if !pn.IsEmpty() {
						pairs[jid.ToNonAD()] = pn.ToNonAD()
					}
				}
			}
		}
	}
	return newChatResult{Status: "contacts", Contacts: buildNewChatContacts(contacts, pairs, existing, cli.Store.GetJID().ToNonAD())}, nil
}

func formatNewChatPhone(pn types.JID) string {
	if pn.Server != types.DefaultUserServer || pn.User == "" {
		return ""
	}
	number := "+" + pn.User
	if parsed, err := phonenumbers.Parse(number, ""); err == nil {
		return phonenumbers.Format(parsed, phonenumbers.INTERNATIONAL)
	}
	return number
}

func buildNewChatContacts(contacts map[types.JID]types.ContactInfo, pairs map[types.JID]types.JID, existing map[string]bool, own types.JID) []newChatContact {
	pnToLid := make(map[types.JID]types.JID, len(pairs))
	for lid, pn := range pairs {
		pnToLid[pn.ToNonAD()] = lid.ToNonAD()
	}
	rows := make(map[string]newChatContact, len(contacts)+1)
	for raw, info := range contacts {
		jid := raw.ToNonAD()
		if jid.User == "" || (jid.Server != types.DefaultUserServer && jid.Server != types.HiddenUserServer) {
			continue
		}
		pn, lid := jid, types.JID{}
		if jid.Server == types.HiddenUserServer {
			lid = jid
			pn = pairs[lid]
		} else {
			lid = pnToLid[pn]
		}
		if !pn.IsEmpty() {
			jid = chooseNewChatIdentity(pn, lid, func(id types.JID) bool { return existing[id.String()] })
		}
		phone := formatNewChatPhone(pn)
		savedName := store.FirstValidName(info.FullName, info.FirstName)
		name := store.FirstValidName(savedName, store.PublicName(info.PushName), info.BusinessName)
		if name == "" {
			name = phone
		}
		if name == "" {
			name = "Contacto sin nombre"
		}
		row := newChatContact{JID: jid.String(), Name: name, Phone: phone, Saved: savedName != "", Own: !pn.IsEmpty() && pn == own}
		old, ok := rows[row.JID]
		if !ok || row.Saved && !old.Saved {
			rows[row.JID] = row
		}
	}
	if !own.IsEmpty() {
		lid := pnToLid[own]
		jid := chooseNewChatIdentity(own, lid, func(id types.JID) bool { return existing[id.String()] })
		rows[jid.String()] = newChatContact{JID: jid.String(), Name: "Tú", Phone: formatNewChatPhone(own), Saved: true, Own: true}
	}
	out := make([]newChatContact, 0, len(rows))
	for _, row := range rows {
		out = append(out, row)
	}
	return out
}
