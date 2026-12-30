package waclient

import (
	"context"
	"encoding/base64"
	"errors"
	"net/url"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/nyaruka/phonenumbers"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

type newChatResult struct {
	Status   string           `json:"status"`
	JID      string           `json:"jid,omitempty"`
	Name     string           `json:"name,omitempty"`
	Phone    string           `json:"phone,omitempty"`
	Avatar   *string          `json:"avatar,omitempty"`
	Own      bool             `json:"own,omitempty"`
	Contacts []newChatContact `json:"contacts,omitempty"`
}
type newChatContact struct {
	JID   string `json:"jid"`
	Name  string `json:"name"`
	Phone string `json:"phone"`
	Saved bool   `json:"saved"`
	Own   bool   `json:"own"`
}
type newChatEntry struct {
	result newChatResult
	until  time.Time
}
type newChatCache struct {
	mu       sync.Mutex
	account  string
	entries  map[string]newChatEntry
	requests []time.Time
}

// lookup serializes checks so concurrent requests for the same number share one result.
func (c *newChatCache) lookup(account, number string, now time.Time, check func() (newChatResult, error)) newChatResult {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.account != account {
		c.account = account
		c.entries = make(map[string]newChatEntry)
		c.requests = nil
	}
	for key, entry := range c.entries {
		if !now.Before(entry.until) {
			delete(c.entries, key)
		}
	}
	if item, ok := c.entries[number]; ok {
		return item.result
	}
	kept := c.requests[:0]
	for _, t := range c.requests {
		if now.Sub(t) < time.Minute {
			kept = append(kept, t)
		}
	}
	c.requests = kept
	if len(c.requests) >= 10 {
		return newChatResult{Status: "limited"}
	}
	c.requests = append(c.requests, now)
	result, err := check()
	if err != nil {
		return newChatResult{Status: "unavailable"}
	}
	if len(c.entries) >= 256 {
		c.entries = make(map[string]newChatEntry)
	}
	c.entries[number] = newChatEntry{result: result, until: now.Add(10 * time.Minute)}
	return result
}

func (c *newChatCache) clear() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.account = ""
	c.entries = nil
	c.requests = nil
}

func normalizeNewChatNumber(input, own string) (string, string, bool) {
	input = strings.TrimSpace(input)
	if strings.HasPrefix(strings.ToLower(input), "wa.me/") || strings.HasPrefix(strings.ToLower(input), "api.whatsapp.com/") {
		input = "https://" + input
	}
	if strings.Contains(input, "://") {
		u, err := url.Parse(input)
		if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.User != nil || u.Port() != "" || u.Fragment != "" {
			return "", "", false
		}
		switch {
		case strings.EqualFold(u.Hostname(), "wa.me") && strings.Count(u.Path, "/") == 1:
			input = strings.TrimPrefix(u.Path, "/")
		case strings.EqualFold(u.Hostname(), "api.whatsapp.com") && u.Path == "/send" && len(u.Query()["phone"]) == 1:
			input = u.Query().Get("phone")
			if strings.HasPrefix(input, " ") {
				input = "+" + strings.TrimLeft(input, " ")
			}
		default:
			return "", "", false
		}
	}
	if strings.HasPrefix(input, "00") {
		input = "+" + input[2:]
	}
	for i, r := range input {
		if unicode.IsDigit(r) && r <= '9' || r == '+' && i == 0 || r == ' ' || r == '-' || r == '(' || r == ')' {
			continue
		}
		return "", "", false
	}
	ownNumber, err := phonenumbers.Parse("+"+own, "")
	region := ""
	if err == nil {
		region = phonenumbers.GetRegionCodeForNumber(ownNumber)
	}
	number, err := phonenumbers.Parse(input, region)
	if err != nil || !phonenumbers.IsPossibleNumber(number) || !phonenumbers.IsValidNumber(number) {
		return "", "", false
	}
	return phonenumbers.Format(number, phonenumbers.E164), phonenumbers.Format(number, phonenumbers.INTERNATIONAL), true
}

// NewChat handles local contacts and explicit, rate-limited number checks.
func (c *Client) NewChat(a protocol.NewChatArgs) (any, error) {
	parent, finish, ok := c.startOperation()
	if !ok {
		return nil, errors.New("operation unavailable")
	}
	defer finish()
	cli := c.currentWA()
	if cli == nil || cli.Store == nil || cli.Store.ID == nil {
		return newChatResult{Status: "offline"}, nil
	}
	ctx, cancel := context.WithTimeout(parent, 25*time.Second)
	defer cancel()
	own := cli.Store.GetJID().ToNonAD()
	if a.Action == "contacts" {
		return c.newChatContacts(ctx, cli)
	}
	number, formatted, valid := normalizeNewChatNumber(a.Input, own.User)
	if !valid {
		return newChatResult{Status: "incomplete"}, nil
	}
	if a.Action == "prepare" {
		return newChatResult{Status: "ready", Phone: formatted}, nil
	}
	if !cli.IsConnected() {
		return newChatResult{Status: "offline", Phone: formatted}, nil
	}
	return c.newChats.lookup(own.String(), number, time.Now(), func() (newChatResult, error) {
		var identityErr error
		result, err := checkNewChatNumber(ctx, number, formatted, own.User, cli.IsOnWhatsApp, func(pn, lid types.JID) types.JID {
			if lid.Server != types.HiddenUserServer {
				if cli.Store.LIDs == nil {
					identityErr = errors.New("mapping unavailable")
					return types.JID{}
				}
				lid, identityErr = cli.Store.LIDs.GetLIDForPN(ctx, pn)
				if identityErr != nil {
					return types.JID{}
				}
			}
			var selected types.JID
			selected, identityErr = c.selectNewChatIdentity(ctx, pn, lid)
			return selected
		}, func(lid types.JID) (types.JID, error) {
			if cli.Store.LIDs == nil {
				return types.JID{}, errors.New("mapping unavailable")
			}
			return cli.Store.LIDs.GetPNForLID(ctx, lid)
		})
		if identityErr != nil {
			return newChatResult{}, errors.New("identity unavailable")
		}
		if err != nil || result.Status != "found" {
			return result, err
		}
		jid, _ := types.ParseJID(result.JID)
		if result.Name == "" {
			result.Name = c.contactName(ctx, cli, jid)
		}
		result.Avatar = newChatPhotoWithin(ctx, 3*time.Second, func(photoCtx context.Context) *string {
			info, err := cli.GetProfilePictureInfo(photoCtx, jid, &whatsmeow.GetProfilePictureParams{Preview: true})
			if err != nil || info == nil || info.URL == "" {
				return nil
			}
			body, err := downloadAvatarImage(photoCtx, info.URL)
			if err != nil {
				return nil
			}
			png, err := encodeAvatarPNGSide(body, thumbAvatarSide)
			if err != nil {
				return nil
			}
			image := "data:image/png;base64," + base64.StdEncoding.EncodeToString(png)
			return &image
		})
		return result, nil
	}), nil
}

func newChatPhotoWithin(parent context.Context, limit time.Duration, fetch func(context.Context) *string) *string {
	ctx, cancel := context.WithTimeout(parent, limit)
	defer cancel()
	result := make(chan *string, 1)
	go func() { result <- fetch(ctx) }()
	select {
	case image := <-result:
		return image
	case <-ctx.Done():
		return nil
	}
}

func chooseNewChatIdentity(pn, lid types.JID, exists func(types.JID) bool) types.JID {
	pn, lid = pn.ToNonAD(), lid.ToNonAD()
	if !pn.IsEmpty() && exists(pn) {
		return pn
	}
	if !lid.IsEmpty() && exists(lid) {
		return lid
	}
	if !pn.IsEmpty() {
		return pn
	}
	return lid
}

func (c *Client) selectNewChatIdentity(ctx context.Context, pn, lid types.JID) (types.JID, error) {
	if c.chats == nil {
		return types.JID{}, errors.New("chats unavailable")
	}
	ids, err := c.chats.ChatJIDs(ctx)
	if err != nil {
		return types.JID{}, errors.New("chats unavailable")
	}
	return chooseNewChatIdentity(pn, lid, func(jid types.JID) bool { return ids[jid.String()] }), nil
}

func checkNewChatNumber(ctx context.Context, number, formatted, own string, check func(context.Context, []string) ([]types.IsOnWhatsAppResponse, error), choose func(types.JID, types.JID) types.JID, resolve ...func(types.JID) (types.JID, error)) (newChatResult, error) {
	rows, err := check(ctx, []string{number})
	if err != nil || len(rows) != 1 {
		return newChatResult{}, errors.New("lookup unavailable")
	}
	row := rows[0]
	if !row.IsIn {
		return newChatResult{Status: "not_found", Phone: formatted}, nil
	}
	pn := types.NewJID(strings.TrimPrefix(number, "+"), types.DefaultUserServer)
	if row.JID.Server == types.DefaultUserServer {
		pn = row.JID.ToNonAD()
	}
	if row.JID.Server == types.HiddenUserServer {
		if len(resolve) > 0 {
			mapped, err := resolve[0](row.JID)
			if err != nil {
				return newChatResult{}, errors.New("mapping unavailable")
			}
			if mapped.Server == types.DefaultUserServer && !mapped.IsEmpty() {
				pn = mapped.ToNonAD()
			}
		}
	}
	if parsed, err := phonenumbers.Parse("+"+pn.User, ""); err == nil {
		formatted = phonenumbers.Format(parsed, phonenumbers.INTERNATIONAL)
	}
	result := newChatResult{Status: "found", JID: choose(pn, row.JID).String(), Phone: formatted, Own: pn.User == own}
	if row.VerifiedName != nil && row.VerifiedName.Details != nil {
		result.Name = store.CleanName(row.VerifiedName.Details.GetVerifiedName())
	}
	return result, nil
}
