package waclient

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
)

// decryptPollVote engancha el descifrado de votos con el cliente whatsmeow actual.
func (c *Client) decryptPollVote(info types.MessageInfo, msg *waE2E.Message) (*waE2E.PollVoteMessage, error) {
	cli := c.currentWA()
	if cli == nil || cli.Store == nil {
		return nil, errors.New("unavailable")
	}
	ctx := c.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	vote, err := cli.DecryptPollVote(ctx, &events.Message{Info: info, Message: msg})
	if err == nil && vote != nil {
		return vote, nil
	}
	update := msg.GetPollUpdateMessage()
	if update == nil {
		return vote, err
	}
	key := update.GetPollCreationMessageKey()
	if key == nil || !key.GetFromMe() {
		return vote, err
	}
	// getOrigSenderFromKey de whatsmeow devuelve Info.Sender cuando FromMe:
	// si el teléfono cifró con la identidad PN/LID original de la encuesta y el
	// evento llega con la otra, reintentamos con el autor guardado.
	for _, sender := range c.pollDecryptSenders(ctx, cli, info, key.GetID()) {
		if sender == info.Sender.ToNonAD() {
			continue
		}
		retry := info
		retry.Sender = sender
		retry.SenderAlt = types.JID{}
		if retryVote, retryErr := cli.DecryptPollVote(ctx, &events.Message{Info: retry, Message: msg}); retryErr == nil && retryVote != nil {
			return retryVote, nil
		}
	}
	return vote, err
}

func (c *Client) pollDecryptSenders(ctx context.Context, cli *whatsmeow.Client, info types.MessageInfo, pollID string) []types.JID {
	var candidates []types.JID
	chat := info.Chat.ToNonAD()
	if c.chats != nil && pollID != "" {
		if pollMsg, err := c.chats.GetMessage(chat.String(), pollID); err == nil {
			for _, raw := range []string{pollMsg.PollAuthor, pollMsg.SenderJID} {
				if parsed, err := types.ParseJID(raw); err == nil && isPersonJID(parsed.ToNonAD()) {
					candidates = append(candidates, parsed)
				}
			}
		}
	}
	if cli != nil && cli.Store != nil {
		candidates = append(candidates, cli.Store.GetJID(), cli.Store.GetLID())
		if cli.Store.LIDs != nil {
			if info.Sender.Server == types.HiddenUserServer {
				if pn, err := cli.Store.LIDs.GetPNForLID(ctx, info.Sender); err == nil && !pn.IsEmpty() {
					candidates = append(candidates, pn)
				}
			} else if info.Sender.Server == types.DefaultUserServer {
				if lid, err := cli.Store.LIDs.GetLIDForPN(ctx, info.Sender); err == nil && !lid.IsEmpty() {
					candidates = append(candidates, lid)
				}
			}
		}
		if cli.Store.MsgSecrets != nil {
			base := uniqueJIDs(candidates)
			for _, sender := range base {
				if secret, realSender, err := cli.Store.MsgSecrets.GetMessageSecret(ctx, chat, sender, types.MessageID(pollID)); err == nil && len(secret) > 0 {
					candidates = append(candidates, realSender)
				}
			}
		}
	}
	out := make([]types.JID, 0, len(candidates))
	for _, jid := range uniqueJIDs(candidates) {
		if isPersonJID(jid) && jid != info.Sender.ToNonAD() {
			out = append(out, jid)
		}
	}
	return out
}

// buildPollBody arma una encuesta con su MessageSecret de 32 bytes, que viaja
// en el RetryPayload para que un reintento use exactamente el mismo.
func buildPollBody(question string, options []string, multiple bool) (*waE2E.Message, error) {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return nil, err
	}
	items := make([]*waE2E.PollCreationMessage_Option, len(options))
	for i, name := range options {
		items[i] = &waE2E.PollCreationMessage_Option{OptionName: proto.String(name)}
	}
	selectable := uint32(1)
	if multiple {
		selectable = 0
	}
	return &waE2E.Message{
		PollCreationMessage: &waE2E.PollCreationMessage{Name: proto.String(question), Options: items, SelectableOptionsCount: proto.Uint32(selectable)},
		MessageContextInfo:  &waE2E.MessageContextInfo{MessageSecret: secret},
	}, nil
}

type pollNet struct {
	encrypt func(context.Context, *types.MessageInfo, *waE2E.PollVoteMessage) (*waE2E.PollUpdateMessage, error)
	send    func(context.Context, types.JID, *waE2E.Message, ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error)
	resolve func(context.Context, types.JID, store.Message) (types.JID, types.JID, error)
}

func (c *Client) votePoll(parent context.Context, jid types.JID, a protocol.SendArgs) (any, error) {
	cli := c.currentWA()
	if cli == nil || !cli.IsConnected() || cli.Store == nil {
		return nil, ErrOffline
	}
	ctx, cancel := context.WithTimeout(parent, 25*time.Second)
	defer cancel()
	net := &pollNet{encrypt: cli.EncryptPollVote, send: cli.SendMessage, resolve: func(ctx context.Context, jid types.JID, m store.Message) (types.JID, types.JID, error) {
		return c.resolvePollVoteTarget(ctx, cli, jid, m)
	}}
	return c.votePollWith(ctx, jid, a, net)
}

func isPersonJID(jid types.JID) bool {
	return jid.User != "" && (jid.Server == types.DefaultUserServer || jid.Server == types.HiddenUserServer)
}

func uniqueJIDs(list []types.JID) []types.JID {
	out := make([]types.JID, 0, len(list))
	for _, jid := range list {
		jid = jid.ToNonAD()
		if jid.IsEmpty() {
			continue
		}
		seen := false
		for _, prev := range out {
			if prev == jid {
				seen = true
				break
			}
		}
		if !seen {
			out = append(out, jid)
		}
	}
	return out
}

// pollAuthorFromSecrets resuelve el autor original con el que whatsmeow guardó
// el secreto de la encuesta (direccionamiento PN o LID real del chat).
func (c *Client) pollAuthorFromSecrets(ctx context.Context, cli *whatsmeow.Client, jid, chat types.JID, m store.Message) types.JID {
	if cli == nil || cli.Store == nil || cli.Store.MsgSecrets == nil {
		return types.JID{}
	}
	chats := uniqueJIDs([]types.JID{chat, jid})
	var senders []types.JID
	if m.FromMe {
		senders = append(senders, cli.Store.GetJID(), cli.Store.GetLID())
	}
	if m.SenderJID != "" {
		if parsed, err := types.ParseJID(m.SenderJID); err == nil && isPersonJID(parsed.ToNonAD()) {
			senders = append(senders, parsed)
		}
	}
	if !m.FromMe && chat.Server != types.GroupServer {
		senders = append(senders, chat)
	}
	senders = uniqueJIDs(senders)
	if cli.Store.LIDs != nil {
		extra := make([]types.JID, 0, len(senders))
		for _, sender := range senders {
			if sender.Server == types.HiddenUserServer {
				if pn, err := cli.Store.LIDs.GetPNForLID(ctx, sender); err == nil && !pn.IsEmpty() {
					extra = append(extra, pn)
				}
			} else if sender.Server == types.DefaultUserServer {
				if lid, err := cli.Store.LIDs.GetLIDForPN(ctx, sender); err == nil && !lid.IsEmpty() {
					extra = append(extra, lid)
				}
			}
		}
		senders = uniqueJIDs(append(senders, extra...))
	}
	for _, chatCandidate := range chats {
		for _, sender := range senders {
			secret, realSender, err := cli.Store.MsgSecrets.GetMessageSecret(ctx, chatCandidate, sender, types.MessageID(m.ID))
			if err != nil || len(secret) == 0 {
				continue
			}
			if real := realSender.ToNonAD(); isPersonJID(real) {
				return real
			}
		}
	}
	return types.JID{}
}

// resolvePollVoteTarget alinea Chat y Sender con el direccionamiento real del
// chat y con el autor original de la encuesta: EncryptPollVote decide con
// Sender.Server si cifra con la identidad LID o la del número y pone ese mismo
// JID como Participant de la clave.
func (c *Client) resolvePollVoteTarget(ctx context.Context, cli *whatsmeow.Client, jid types.JID, m store.Message) (types.JID, types.JID, error) {
	chat := jid.ToNonAD()
	if m.OriginalChatJID != "" {
		if raw, err := types.ParseJID(m.OriginalChatJID); err == nil && !raw.IsEmpty() {
			chat = raw.ToNonAD()
		}
	}
	var author types.JID
	if m.PollAuthor != "" {
		if parsed, err := types.ParseJID(m.PollAuthor); err == nil && isPersonJID(parsed.ToNonAD()) {
			author = parsed.ToNonAD()
		}
	}
	if author.IsEmpty() {
		author = c.pollAuthorFromSecrets(ctx, cli, jid, chat, m)
	}
	if author.IsEmpty() && m.SenderJID != "" {
		if parsed, err := types.ParseJID(m.SenderJID); err == nil && isPersonJID(parsed.ToNonAD()) {
			author = parsed.ToNonAD()
		}
	}
	direct := chat.Server == types.DefaultUserServer || chat.Server == types.HiddenUserServer
	ownIdentity := types.JID{}
	if cli != nil && cli.Store != nil {
		if direct && chat.Server == types.HiddenUserServer {
			ownIdentity = cli.Store.GetLID().ToNonAD()
		} else {
			ownIdentity = cli.Store.GetJID().ToNonAD()
		}
	}
	if author.IsEmpty() {
		if m.FromMe && isPersonJID(ownIdentity) {
			author = ownIdentity
		} else {
			author = chat
		}
	}
	if direct {
		if m.FromMe && isPersonJID(ownIdentity) {
			author = ownIdentity
		} else if !m.FromMe && cli != nil && cli.Store != nil && cli.Store.LIDs != nil && isPersonJID(author) {
			if chat.Server == types.HiddenUserServer && author.Server == types.DefaultUserServer {
				if lid, err := cli.Store.LIDs.GetLIDForPN(ctx, author); err == nil && isPersonJID(lid.ToNonAD()) {
					author = lid.ToNonAD()
				}
			} else if chat.Server == types.DefaultUserServer && author.Server == types.HiddenUserServer {
				if pn, err := cli.Store.LIDs.GetPNForLID(ctx, author); err == nil && isPersonJID(pn.ToNonAD()) {
					author = pn.ToNonAD()
				}
			}
		}
	}
	return chat, author, nil
}

func (c *Client) pollVoteTarget(ctx context.Context, jid types.JID, m store.Message, net *pollNet) (types.JID, types.JID) {
	if net != nil && net.resolve != nil {
		if chat, author, err := net.resolve(ctx, jid, m); err == nil && !chat.IsEmpty() && !author.IsEmpty() {
			return chat, author
		}
	}
	chat := jid.ToNonAD()
	if m.OriginalChatJID != "" {
		if raw, err := types.ParseJID(m.OriginalChatJID); err == nil && !raw.IsEmpty() {
			chat = raw.ToNonAD()
		}
	}
	author := chat
	if m.PollAuthor != "" {
		if parsed, err := types.ParseJID(m.PollAuthor); err == nil && !parsed.IsEmpty() {
			author = parsed.ToNonAD()
		}
	} else if m.SenderJID != "" {
		if parsed, err := types.ParseJID(m.SenderJID); err == nil && !parsed.IsEmpty() {
			author = parsed.ToNonAD()
		}
	}
	return chat, author
}

func optionHashes(poll *store.Poll, indices []int) ([][]byte, error) {
	if len(indices) > len(poll.Options) || !poll.Multiple && len(indices) > 1 {
		return nil, ErrInvalidArgs
	}
	hashes := make([][]byte, 0, len(indices))
	for _, index := range indices {
		if index < 0 || index >= len(poll.Options) {
			return nil, ErrInvalidArgs
		}
		option := poll.Options[index]
		if option.Hash != "" {
			if raw, err := hex.DecodeString(option.Hash); err == nil && len(raw) == 32 {
				hashes = append(hashes, raw)
				continue
			}
		}
		sum := sha256.Sum256([]byte(option.Name))
		hashes = append(hashes, sum[:])
	}
	return hashes, nil
}

func (c *Client) votePollWith(ctx context.Context, jid types.JID, a protocol.SendArgs, net *pollNet) (any, error) {
	if net == nil || net.encrypt == nil || net.send == nil {
		return nil, ErrOffline
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	chat := jid.String()
	m, err := c.chats.GetMessage(chat, *a.MessageID)
	if err != nil {
		return nil, err
	}
	if m.Kind != "poll" || m.Poll == nil {
		return nil, ErrInvalidArgs
	}
	hashes, err := optionHashes(m.Poll, a.VoteOptions)
	if err != nil {
		return nil, err
	}
	targetChat, sender := c.pollVoteTarget(ctx, jid, m, net)
	info := &types.MessageInfo{
		MessageSource: types.MessageSource{Chat: targetChat, Sender: sender.ToNonAD(), IsFromMe: m.FromMe, IsGroup: targetChat.Server == types.GroupServer},
		ID:            types.MessageID(m.ID),
	}
	update, err := net.encrypt(ctx, info, &waE2E.PollVoteMessage{SelectedOptions: hashes})
	if err != nil {
		return nil, err
	}
	if update == nil {
		return nil, errors.New("vote unavailable")
	}
	if _, err = net.send(ctx, jid, &waE2E.Message{PollUpdateMessage: update}, whatsmeow.SendRequestExtra{Timeout: 20 * time.Second}); err != nil {
		return nil, err
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	tsMs := update.GetSenderTimestampMS()
	if tsMs <= 0 {
		tsMs = time.Now().UnixMilli()
	}
	updated, err := c.chats.PutPollVote(chat, m.ID, "me", hashes, tsMs, true)
	if err != nil {
		return nil, err
	}
	c.emit("message_upsert", map[string]any{"message": updated, "live": false})
	return map[string]any{"message": updated}, nil
}
