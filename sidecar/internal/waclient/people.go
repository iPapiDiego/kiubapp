package waclient

import (
	"context"
	"errors"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

const senderPage = "messages_by_sender"

type personInfo struct {
	Partial bool `json:"partial,omitempty"`
	personRef
	Alias        string              `json:"alias,omitempty"`
	About        *string             `json:"about"`
	CommonGroups []store.CommonGroup `json:"common_groups"`
}

type mention struct {
	ID string `json:"id"`
	personRef
	Me bool `json:"me,omitempty"`
}

// people prepara la traducción con la agenda y el mapa LID de la sesión.
func (c *Client) people(ctx context.Context, cli *whatsmeow.Client) people {
	p := people{pn: c.syncer.ResolvePN, lid: c.syncer.ResolveLID}
	if cli != nil {
		p.name = func(jid types.JID) string { return c.contactName(ctx, cli, jid) }
		if cli.Store != nil {
			p.own = cli.Store.GetJID().ToNonAD()
		}
	}
	return p
}

// senderIDs son los identificadores con que una persona puede figurar en el historial.
func senderIDs(jid, pn, lid types.JID) []string {
	seen := map[types.JID]bool{}
	out := []string{}
	for _, id := range []types.JID{jid.ToNonAD(), pn, lid} {
		if id.User != "" && !seen[id] {
			seen[id] = true
			out = append(out, id.String())
		}
	}
	return out
}

// BeginPeople atiende las consultas sobre personas fuera del lector NDJSON.
func (c *Client) BeginPeople(cmd string, a protocol.PeopleArgs, done func(any, error)) {
	ctx, finish, ok := c.startOperation()
	if !ok {
		done(nil, errors.New("operation unavailable"))
		return
	}
	go func() {
		defer finish()
		done(c.peopleRequest(ctx, cmd, a))
	}()
}

func (c *Client) peopleRequest(ctx context.Context, cmd string, a protocol.PeopleArgs) (any, error) {
	switch cmd {
	case "person_info":
		return c.personInfo(ctx, a.JID, a.LocalOnly != nil && *a.LocalOnly)
	case senderPage:
		jid, err := types.ParseJID(a.Sender)
		if err != nil {
			return nil, err
		}
		pn, lid := c.people(ctx, nil).ids(jid)
		return c.chats.MessagesBySender(a.ChatJID, senderIDs(jid, pn, lid), a.Limit, a.Before)
	case "resolve_mentions":
		return map[string]any{"people": c.people(ctx, c.currentWA()).mentions(a.IDs)}, nil
	}
	return nil, errors.New("unknown command")
}

func (c *Client) personInfo(parent context.Context, raw string, localOnly bool) (personInfo, error) {
	jid, err := types.ParseJID(raw)
	if err != nil {
		return personInfo{}, err
	}
	ctx, cancel := context.WithTimeout(parent, infoTimeout)
	defer cancel()
	cli := c.currentWA()
	who := c.people(ctx, cli)
	pn, lid := who.ids(jid)
	out := personInfo{personRef: who.ref(pn, lid), Partial: true}
	if !pn.IsEmpty() && !lid.IsEmpty() {
		out.Alias = lid.String()
	}
	if out.CommonGroups, err = c.chats.SenderGroups(senderIDs(jid, pn, lid)); err != nil {
		return personInfo{}, err
	}
	if !localOnly && cli != nil && cli.IsConnected() {
		var complete bool
		out.About, complete = userAbout(ctx, cli, jid)
		out.Partial = !complete
	}
	return out, nil
}

// userAbout devuelve la «Info» de una persona si está visible.
func userAbout(ctx context.Context, cli *whatsmeow.Client, jid types.JID) (*string, bool) {
	users, err := cli.GetUserInfo(ctx, []types.JID{jid})
	if err != nil || len(users) == 0 {
		return nil, false
	}
	for _, user := range users {
		if about := store.ClipRunes(user.Status, maxAboutRunes); about != "" {
			return &about, true
		}
	}
	return nil, true
}

// mentions pone nombre a los números que siguen a una @; los desconocidos se omiten.
func (p people) mentions(ids []string) []mention {
	out := []mention{}
	for _, id := range ids {
		pn, lid := types.NewJID(id, types.DefaultUserServer), types.NewJID(id, types.HiddenUserServer)
		if found := p.pn; found != nil && !found(lid).IsEmpty() {
			pn, lid = p.ids(lid)
		} else if p.lid != nil && !p.lid(pn).IsEmpty() {
			pn, lid = p.ids(pn)
		} else if p.name != nil && store.CleanName(p.name(pn)) != "" {
			lid = types.JID{}
		} else if p.name != nil && store.CleanName(p.name(lid)) != "" {
			pn = types.JID{}
		} else {
			continue
		}
		m := mention{ID: id, personRef: p.ref(pn, lid), Me: p.isOwn(pn, lid)}
		if m.Name != "" {
			out = append(out, m)
		}
	}
	return out
}
