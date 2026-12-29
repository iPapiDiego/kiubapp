package sync

import (
	"math"
	"strings"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"whatsapp-app/sidecar/internal/store"
	"whatsapp-app/sidecar/internal/vcard"
)

const (
	receivedPollOptions = 12
	receivedOptionRunes = 100
	receivedCards       = 20
)

// voteDecryptor incrusta la función opcional que descifra votos para no añadir
// imports ni líneas extra al struct Engine.
type voteDecryptor struct {
	DecryptVote func(types.MessageInfo, *waE2E.Message) (*waE2E.PollVoteMessage, error)
	DecryptEdit func(*events.Message) (*waE2E.Message, error)
}

func receivedPoll(pollMsg *waE2E.PollCreationMessage) *store.Poll {
	if pollMsg == nil {
		return nil
	}
	poll := &store.Poll{Question: store.ClipRunes(pollMsg.GetName(), 255), Options: []store.PollOption{}, Multiple: pollMsg.GetSelectableOptionsCount() != 1}
	for _, option := range pollMsg.GetOptions() {
		if len(poll.Options) >= receivedPollOptions {
			break
		}
		original := option.GetOptionName()
		name := store.ClipRunes(original, receivedOptionRunes)
		item := store.PollOption{Name: name}
		if len(name) < len(original) || name != original {
			item.Hash = store.HashOptionName(original)
		}
		poll.Options = append(poll.Options, item)
	}
	return poll
}

func receivedLocation(x *waE2E.LocationMessage) *store.Location {
	if x == nil || x.DegreesLatitude == nil || x.DegreesLongitude == nil {
		return nil
	}
	lat, lng := x.GetDegreesLatitude(), x.GetDegreesLongitude()
	if math.IsNaN(lat) || math.IsNaN(lng) || math.IsInf(lat, 0) || math.IsInf(lng, 0) || lat < -90 || lat > 90 || lng < -180 || lng > 180 {
		return nil
	}
	return &store.Location{Latitude: lat, Longitude: lng, Name: store.ClampBytesUTF8(x.GetName(), 400), Address: store.ClampBytesUTF8(x.GetAddress(), 400)}
}

func receivedContacts(core *waE2E.Message) []store.Contact {
	cards := []store.Contact{}
	add := func(x *waE2E.ContactMessage) {
		if x == nil || len(cards) >= receivedCards {
			return
		}
		card, ok := vcard.Parse(x.GetVcard())
		if !ok {
			return
		}
		if card.Phones == nil {
			card.Phones = []store.ContactPhone{}
		}
		cards = append(cards, card)
	}
	if x := core.GetContactMessage(); x != nil {
		add(x)
	}
	if array := core.GetContactsArrayMessage(); array != nil {
		for _, x := range array.GetContacts() {
			if len(cards) >= receivedCards {
				break
			}
			add(x)
		}
	}
	if len(cards) == 0 {
		return nil
	}
	return cards
}

// richFields extrae encuesta, ubicación o contactos ya acotados del mensaje entrante.
func richFields(core *waE2E.Message) (*store.Poll, *store.Location, []store.Contact) {
	if core == nil {
		return nil, nil, nil
	}
	if pollMsg := pollCreationMessage(core); pollMsg != nil {
		return receivedPoll(pollMsg), nil, nil
	}
	if location := core.GetLocationMessage(); location != nil {
		return nil, receivedLocation(location), nil
	}
	if core.GetContactMessage() != nil || core.GetContactsArrayMessage() != nil {
		return nil, nil, receivedContacts(core)
	}
	return nil, nil, nil
}

func (e *Engine) voteVoter(info types.MessageInfo) string {
	if info.IsFromMe {
		return "me"
	}
	sender := info.Sender.ToNonAD()
	if !info.SenderAlt.IsEmpty() {
		alt := info.SenderAlt.ToNonAD()
		if (sender.Server == types.HiddenUserServer && alt.Server == types.DefaultUserServer) || sender.IsEmpty() {
			sender = alt
		}
	}
	sender = e.Person(sender)
	if sender.IsEmpty() {
		return ""
	}
	return sender.String()
}

func (e *Engine) pollAuthorMatchesJID(author types.JID, pollMsg store.Message) bool {
	if author.IsEmpty() {
		return false
	}
	for _, storedRaw := range []string{pollMsg.PollAuthor, pollMsg.SenderJID} {
		if storedRaw == "" {
			continue
		}
		if stored, err := types.ParseJID(storedRaw); err == nil && e.sameActor(author, stored) {
			return true
		}
	}
	return false
}

func (e *Engine) pollSenderIsAuthor(info types.MessageInfo, pollMsg store.Message) bool {
	if !info.Sender.IsEmpty() && e.pollAuthorMatchesJID(info.Sender.ToNonAD(), pollMsg) {
		return true
	}
	return !info.SenderAlt.IsEmpty() && e.pollAuthorMatchesJID(info.SenderAlt.ToNonAD(), pollMsg)
}

func (e *Engine) pollAuthorMatches(chat string, info types.MessageInfo, pollMsg store.Message, key *waCommon.MessageKey) bool {
	if key.GetFromMe() {
		// FromMe en la clave es respecto a quien vota: si el voto es de esta
		// cuenta, la encuesta también lo es; si no, el votante debe ser su autor.
		if info.IsFromMe {
			return pollMsg.FromMe
		}
		return e.pollSenderIsAuthor(info, pollMsg)
	}
	raw := key.GetRemoteJID()
	if strings.HasSuffix(chat, "@g.us") {
		raw = key.GetParticipant()
	}
	if raw == "" {
		return true
	}
	author, err := types.ParseJID(raw)
	if err != nil {
		return false
	}
	return e.pollAuthorMatchesJID(author, pollMsg)
}

// applyPollVote valida el voto contra la encuesta y su autor y actualiza el recuento.
func (e *Engine) applyPollVote(chat string, info types.MessageInfo, key *waCommon.MessageKey, hashes [][]byte, tsMs int64) (store.Message, bool) {
	if key == nil || key.GetID() == "" || e.Store == nil {
		return store.Message{}, false
	}
	pollMsg, err := e.Store.GetMessage(chat, key.GetID())
	if err != nil || pollMsg.Kind != "poll" || pollMsg.Poll == nil {
		return store.Message{}, false
	}
	if !e.pollAuthorMatches(chat, info, pollMsg, key) {
		return store.Message{}, false
	}
	if len(hashes) > 64 {
		hashes = hashes[:64]
	}
	if tsMs <= 0 {
		tsMs = info.Timestamp.UnixMilli()
	}
	if tsMs <= 0 {
		tsMs = time.Now().UnixMilli()
	}
	updated, err := e.Store.PutPollVote(chat, key.GetID(), e.voteVoter(info), hashes, tsMs, info.IsFromMe)
	if err != nil {
		return store.Message{}, false
	}
	return updated, true
}

// applyHistoryPollVote cuenta un voto que cuelga de la encuesta en el historial:
// la encuesta es el mensaje que lo trae y el votante sale de PollUpdateMessageKey
// (FromMe es esta cuenta; en grupo Participant; en directo el chat).
func (e *Engine) applyHistoryPollVote(chat, pollID string, voteKey *waCommon.MessageKey, hashes [][]byte, tsMs int64) (store.Message, bool) {
	if voteKey == nil || pollID == "" || e.Store == nil {
		return store.Message{}, false
	}
	var info types.MessageInfo
	info.IsFromMe = voteKey.GetFromMe()
	if !info.IsFromMe {
		raw := chat
		if strings.HasSuffix(chat, "@g.us") {
			raw = voteKey.GetParticipant()
		}
		sender, err := types.ParseJID(raw)
		if err != nil {
			return store.Message{}, false
		}
		sender = sender.ToNonAD()
		if sender.IsEmpty() || (sender.Server != types.DefaultUserServer && sender.Server != types.HiddenUserServer) {
			return store.Message{}, false
		}
		info.Sender = sender
	}
	if len(hashes) > 64 {
		hashes = hashes[:64]
	}
	if tsMs <= 0 {
		tsMs = time.Now().UnixMilli()
	}
	voter := e.voteVoter(info)
	if voter == "" {
		return store.Message{}, false
	}
	updated, err := e.Store.PutPollVote(chat, pollID, voter, hashes, tsMs, voteKey.GetFromMe())
	if err != nil {
		return store.Message{}, false
	}
	return updated, true
}

// receivePollVote descifra y cuenta un voto en vivo; nunca interrumpe la sincronización.
func (e *Engine) receivePollVote(info types.MessageInfo, chat string, core *waE2E.Message) {
	update := core.GetPollUpdateMessage()
	if update == nil || update.GetPollCreationMessageKey() == nil || e.DecryptVote == nil {
		return
	}
	vote, err := e.DecryptVote(info, core)
	if err != nil || vote == nil {
		return
	}
	if updated, ok := e.applyPollVote(chat, info, update.GetPollCreationMessageKey(), vote.GetSelectedOptions(), update.GetSenderTimestampMS()); ok {
		e.emitMessage(updated, false)
	}
}
