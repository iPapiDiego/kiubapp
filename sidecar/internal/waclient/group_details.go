package waclient

import (
	"sort"
	"strings"

	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/store"
)

// Topes de lo que sale hacia la interfaz; una línea NDJSON no pasa de 1 MiB.
const (
	maxGroupParticipants = 2048
	maxDescriptionRunes  = 2048
	maxAboutRunes        = 512
)

type personRef struct {
	JID   string `json:"jid"`
	Name  string `json:"name"`
	Phone string `json:"phone,omitempty"`
}

type participant struct {
	personRef
	// Alias es el LID cuando JID es el teléfono, para casar mensajes antiguos.
	Alias string `json:"alias,omitempty"`
	// Role es superadmin, admin o member.
	Role string `json:"role"`
	Me   bool   `json:"me,omitempty"`
}

type groupDetails struct {
	Description string             `json:"description"`
	CreatedAt   int64              `json:"created_at,omitempty"`
	CreatedBy   *personRef         `json:"created_by,omitempty"`
	AdminsSend  bool               `json:"admins_only_send"`
	AdminsEdit  bool               `json:"admins_only_edit"`
	Community   *store.CommonGroup `json:"community,omitempty"`
	Members     []participant      `json:"participants"`
}

// people traduce identificadores de WhatsApp a lo que puede verse en pantalla.
type people struct {
	pn, lid func(types.JID) types.JID
	name    func(types.JID) string
	own     types.JID
}

// ids separa teléfono y LID de una persona a partir de cualquiera de los dos.
func (p people) ids(candidates ...types.JID) (pn, lid types.JID) {
	for _, jid := range candidates {
		jid = jid.ToNonAD()
		switch {
		case jid.User == "":
		case jid.Server == types.DefaultUserServer && pn.IsEmpty():
			pn = jid
		case jid.Server == types.HiddenUserServer && lid.IsEmpty():
			lid = jid
		}
	}
	if pn.IsEmpty() && !lid.IsEmpty() && p.pn != nil {
		if found := p.pn(lid).ToNonAD(); found.Server == types.DefaultUserServer {
			pn = found
		}
	}
	if lid.IsEmpty() && !pn.IsEmpty() && p.lid != nil {
		if found := p.lid(pn).ToNonAD(); found.Server == types.HiddenUserServer {
			lid = found
		}
	}
	return pn, lid
}

// phoneOf devuelve el número solo si es un teléfono de verdad; un LID nunca lo es.
func phoneOf(pn types.JID) string {
	if pn.Server != types.DefaultUserServer || pn.User == "0" {
		return ""
	}
	if phone := store.FallbackName(pn); strings.HasPrefix(phone, "+") {
		return phone
	}
	return ""
}

// ref describe a una persona: teléfono como identificador cuando se conoce.
func (p people) ref(pn, lid types.JID) personRef {
	jid := pn
	if jid.IsEmpty() {
		jid = lid
	}
	out := personRef{JID: jid.String(), Phone: phoneOf(pn)}
	if p.name != nil {
		out.Name = store.CleanName(p.name(jid))
	}
	if out.Name == "" {
		out.Name = out.Phone
	}
	return out
}

func (p people) isOwn(pn, lid types.JID) bool {
	if p.own.User == "" {
		return false
	}
	ownPN, ownLID := p.ids(p.own)
	return !pn.IsEmpty() && pn == ownPN || !lid.IsEmpty() && lid == ownLID
}

func roleRank(role string) int {
	switch role {
	case "superadmin":
		return 0
	case "admin":
		return 1
	}
	return 2
}

// members ordena primero la cuenta propia y los administradores, y recorta después.
func (p people) members(list []types.GroupParticipant) []participant {
	out := make([]participant, 0, len(list))
	for _, item := range list {
		pn, lid := p.ids(item.PhoneNumber, item.LID, item.JID)
		if pn.IsEmpty() && lid.IsEmpty() {
			continue
		}
		m := participant{personRef: p.ref(pn, lid), Role: "member", Me: p.isOwn(pn, lid)}
		if !pn.IsEmpty() && !lid.IsEmpty() {
			m.Alias = lid.String()
		}
		if m.Name == "" {
			m.Name = store.CleanName(item.DisplayName)
		}
		if item.IsSuperAdmin {
			m.Role = "superadmin"
		} else if item.IsAdmin {
			m.Role = "admin"
		}
		out = append(out, m)
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Me != b.Me {
			return a.Me
		}
		if roleRank(a.Role) != roleRank(b.Role) {
			return roleRank(a.Role) < roleRank(b.Role)
		}
		if (a.Name == "") != (b.Name == "") {
			return a.Name != ""
		}
		return strings.ToLower(a.Name) < strings.ToLower(b.Name)
	})
	if len(out) > maxGroupParticipants {
		out = out[:maxGroupParticipants]
	}
	return out
}

// details reúne lo que WhatsApp informa del grupo; la comunidad la completa quien llama.
func (p people) details(group *types.GroupInfo) *groupDetails {
	out := &groupDetails{
		Description: store.ClipRunes(strings.TrimSpace(group.Topic), maxDescriptionRunes),
		AdminsSend:  group.IsAnnounce,
		AdminsEdit:  group.IsLocked,
		Members:     p.members(group.Participants),
	}
	if !group.GroupCreated.IsZero() && group.GroupCreated.Unix() > 0 {
		out.CreatedAt = group.GroupCreated.Unix()
	}
	if pn, lid := p.ids(group.OwnerPN, group.OwnerJID); !pn.IsEmpty() || !lid.IsEmpty() {
		creator := p.ref(pn, lid)
		out.CreatedBy = &creator
	}
	return out
}
